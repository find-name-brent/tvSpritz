/* tvSpritz on the iPad: controls the TV, reads on the tablet, or both.
 * The home-screen copy (tools/build-tablet.js) is this same page with data-app="tablet". */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const P = window.Parsers, E = window.Engine, Stage = window.Stage;
  const TABLET = document.documentElement.dataset.app === 'tablet'; // home-screen copy: there is no TV
  const saved = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  // ---------------- state ----------------
  let ws = null, wsBackoff = 1000;
  let server = null;          // state being shown: the TV's, or this tablet's player's
  let tv = null;              // last state message from the TV
  let mode = TABLET ? 'tablet' : ['tv', 'tablet', 'both'].includes(saved.get('readOn')) ? saved.get('readOn') : 'tv';
  let book = null;            // { id, title, chapters, chapterStarts[], total }
  let renderedChapter = -1;
  let spans = [];             // spans of the rendered chapter
  let spanBase = 0;           // global index of spans[0]
  let highlighted = [];
  let lastUserScroll = 0;
  let following = true;
  let loadingBookId = null;

  // ---------------- websocket ----------------
  function connect() {
    ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onopen = () => { fresh = true; setConn(true); wsBackoff = 1000; };
    ws.onclose = () => {
      setConn(false);
      setTimeout(connect, wsBackoff);
      wsBackoff = Math.min(wsBackoff * 1.7, 6000);
    };
    ws.onerror = () => ws.close();
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.type === 'state') onTv(m);
    };
  }
  setInterval(() => rawSend({ cmd: 'ping' }), 15000);

  function setConn(on) {
    const c = $('#conn');
    c.classList.toggle('on', on);
    c.querySelector('span').textContent = on ? 'Connected to TV' : 'Reconnecting to TV';
  }

  function rawSend(o) {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(o));
    return true;
  }

  // ---------------- reading on the tablet ----------------
  const player = new E.Player({
    onState: (s) => { if (mode === 'tablet') onState(s); },
    onPlace: savePlace,
  });
  let wantedId = null;        // book the player has, or is loading
  let fresh = false;          // next TV message is the first since connecting
  let expectPause = false;    // we asked the TV to pause and it hasn't yet
  let settingsTouched = 0, unsentSettings = null;
  let lastPlace = 0;
  // Place not yet confirmed by the TV: { bookId, index, base, sent }. `base` is where the TV
  // was, so that a place reached on the TV in the meantime is never overwritten.
  let pending = TABLET ? null : saved.get('pendingPlace');
  const setPending = (p) => { pending = p; saved.set('pendingPlace', p); };

  /** Send a command to whichever device is setting the pace. */
  function send(o) {
    if (mode !== 'tablet') { rawSend(o); return; }
    if (o.cmd === 'toggle') player.toggle();
    else if (o.cmd === 'seek') player.seek(o.index);
    else if (o.cmd === 'jump') player.jump(o.delta, o.unit);
    else if (o.cmd === 'open') {
      if (TABLET) openHere(o.bookId, api.place(o.bookId));
      else { player.pause(); rawSend({ ...o, quiet: true }); } // the TV answers with the new book
    } else if (o.cmd === 'settings') {
      player.updateSettings(o.settings);
      if (TABLET) saved.set('settings', player.settings);
      else {
        settingsTouched = Date.now();
        if (!rawSend(o)) unsentSettings = { ...unsentSettings, ...o.settings };
      }
    }
  }

  async function openHere(id, index) {
    player.pause();
    wantedId = id;
    const b = await loadBook(id);
    if (wantedId !== id) return;
    if (!b) { wantedId = null; if (TABLET) player.unload(); return; }
    if (TABLET) saved.set('last', id);
    if (mode === 'tablet') player.load(b, index);
  }

  function savePlace(index, force) {
    if (!force && Date.now() - lastPlace < 5000) return;
    lastPlace = Date.now();
    const id = player.book.id;
    if (TABLET) { api.savePlace(id, index); return; }
    if (!tv || (tv.bookId !== id && !(pending && pending.bookId === id))) return;
    const old = pending && pending.bookId === id ? pending : { base: tv.index };
    const ok = tv.bookId === id && rawSend({ cmd: 'seek', index });
    setPending({ bookId: id, index, base: old.base, sent: ok ? index : old.sent });
  }

  function settlePlace(m, first) {
    if (!pending || pending.bookId !== m.bookId) return;
    if (m.playing) { if (first || mode !== 'tablet') setPending(null); return; }
    if (m.index === pending.index) setPending(null);
    else if (!first) setPending({ ...pending, base: m.index });
    else if (m.index === pending.base || m.index === pending.sent) {
      rawSend({ cmd: 'seek', index: pending.index });
      m.index = pending.index;
    } else setPending(null); // someone read on from the TV since: its place wins
  }

  function onTv(m) {
    const first = fresh || !tv || tv.bookId !== m.bookId;
    const reconnected = fresh;
    fresh = false;
    if (reconnected && unsentSettings) {
      rawSend({ cmd: 'settings', settings: unsentSettings });
      Object.assign(m.settings, unsentSettings);
      unsentSettings = null;
    }
    settlePlace(m, first);
    tv = m;
    if (mode !== 'tablet') { onState(m); return; }
    if (!m.playing) expectPause = false;
    else if (!expectPause) {
      setMode('tv', true);
      toast('The TV started playing, so reading moved there.');
      return;
    } else if (reconnected) rawSend({ cmd: 'pause' });
    if (Date.now() - settingsTouched > 800 && JSON.stringify(E.mergeSettings(E.DEFAULTS, m.settings)) !== JSON.stringify(player.settings)) {
      player.updateSettings(m.settings);
    }
    if (m.bookId !== wantedId) {
      if (m.bookId) openHere(m.bookId, m.index);
      else { wantedId = null; player.unload(); }
    } else if (!m.bookId && !server) player.unload(); // nothing open: show the empty page
    else if (reconnected && player.book && !player.playing && player.index !== m.index) player.load(player.book, m.index);
  }

  /** auto: the TV took over by itself, so leave its place alone and don't remember the choice. */
  function setMode(next, auto) {
    if (TABLET || next === mode) return;
    const was = mode;
    if (was === 'tablet') {
      if (auto) { player.stop(); setPending(null); }
      else {
        player.pause();
        if (tv && player.book && tv.bookId === player.book.id) tv = { ...player.state(), settings: tv.settings };
      }
    }
    mode = next;
    if (!auto) saved.set('readOn', next);
    showMode();
    if (next === 'tv') Stage.close();
    if (next !== 'tablet') {
      if (tv) onState(tv);
      if (next === 'both' && tv && tv.playing) Stage.open();
      return;
    }
    if (!tv) return;
    if (tv.playing) { expectPause = true; rawSend({ cmd: 'pause' }); }
    player.settings = E.mergeSettings(E.DEFAULTS, tv.settings);
    if (!tv.bookId) { wantedId = null; player.unload(); }
    else if (book && book.id === tv.bookId) { wantedId = book.id; player.load(book, tv.index); }
    else openHere(tv.bookId, tv.index);
  }
  function showMode() {
    document.querySelectorAll('#readOn button').forEach((b) => {
      b.classList.toggle('on', b.dataset.v === mode); b.setAttribute('aria-checked', b.dataset.v === mode); });
    $('#follow span').textContent = mode === 'tablet' ? 'Back to your place' : 'Back to where the TV is';
    $('#mirrorIdle').textContent = mode === 'tablet' ? 'Nothing open yet' : 'Nothing on the TV yet';
    $('#mirror').title = mode === 'tv' ? 'What the TV is showing' : 'Open the reading view';
    $('#mirror').classList.toggle('opens', mode !== 'tv');
  }
  document.querySelectorAll('#readOn button').forEach((b) => (b.onclick = () => setMode(b.dataset.v)));

  let toastTimer = null;
  function toast(t) {
    const n = $('#toast');
    n.textContent = t; n.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => n.classList.add('hidden'), 6000);
  }

  Stage.on({ onTap: () => send({ cmd: 'toggle' }), onClose: () => { if (mode === 'tablet') player.pause(); } });
  $('#mirror').onclick = () => { if (mode !== 'tv' && server && server.chunkText) Stage.open(); };
  // screen locked or another app opened: don't read on unseen
  document.addEventListener('visibilitychange', () => { if (document.hidden) player.pause(); });
  window.addEventListener('pagehide', () => player.pause());

  // ---------------- state handling ----------------
  function onState(s) {
    const prev = server;
    server = s;
    const pb = $('#btnPlay');
    pb.querySelector('use').setAttribute('href', s.playing ? '#i-pause' : '#i-play');
    pb.setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    $('#wpmValue').textContent = s.settings.wpm;
    applyLook(s.settings);
    renderMirror(s);
    document.body.classList.toggle('nobook', !s.bookId);
    syncSettingsForm(s.settings);

    if (!s.bookId) {
      book = null; renderedChapter = -1; spans = []; Stage.close();
      $('#text').innerHTML = ''; $('#empty').classList.remove('hidden');
      setTitle('tvSpritz', '');
      $('#chapterSel').innerHTML = ''; $('#chapterPick').classList.add('hidden');
      $('#ticks').innerHTML = '';
      updateScrub();
      return;
    }
    if (!book || book.id !== s.bookId) { loadBook(s.bookId); return; }
    Stage.render(s, book);
    if (mode !== 'tv' && s.playing && !(prev && prev.playing)) { closeDrawers(); Stage.open(); }

    const moved = !prev || prev.index !== s.index || renderedChapter < 0;
    if (following && s.chapter !== renderedChapter) renderChapter(s.chapter);
    highlight(s.index, s.chunkEnd);
    if (following && moved) scrollToCursor(s.playing);
    updateScrub();
  }

  async function loadBook(id) {
    if (loadingBookId === id) return null;
    loadingBookId = id;
    try {
      const j = await api.get(id);
      if (loadingBookId !== id) return null; // another book was opened meanwhile
      book = E.buildBook({ ...j, id });
      const { chapters, chapterStarts, total: n } = book;
      setTitle(j.title, j.author);
      $('#empty').classList.add('hidden');
      $('#chapterSel').innerHTML = chapters
        .map((c, i) => `<option value="${i}">${esc(c.title)}</option>`).join('');
      $('#chapterPick').classList.toggle('hidden', chapters.length < 2);
      $('#ticks').innerHTML = n > 1 ? chapterStarts.slice(1)
        .map((st) => `<i style="left:${(st / (n - 1)) * 100}%"></i>`).join('') : '';
      renderedChapter = -1;
      following = true;
      if (mode !== 'tablet' && server && server.bookId === id) {
        Stage.render(server, book);
        renderChapter(server.chapter);
        highlight(server.index, server.chunkEnd);
        scrollToCursor(false);
        updateScrub();
      }
      refreshLibrary();
      return book;
    } catch (e) {
      console.error(e);
      return null;
    } finally {
      if (loadingBookId === id) loadingBookId = null;
    }
  }

  function setTitle(t, a) {
    $('#bookTitle .t').textContent = t;
    $('#bookTitle .a').textContent = a || '';
    document.title = t === 'tvSpritz' ? t : `${t} on tvSpritz`;
  }

  // ---------------- TV look + mirror ----------------
  const FONT_CSS = { sans: 'var(--ui)', serif: 'var(--book)', mono: 'ui-monospace, Menlo, monospace' };
  function luminance(hex) {
    const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
    if (!m) return 0;
    const v = parseInt(m[1], 16);
    const ch = [v >> 16, (v >> 8) & 255, v & 255].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  let lookKey = '';
  function applyLook(st) {
    const key = [st.highlightColor, st.bgColor, st.textColor, st.font, st.bold, st.pivotPos].join('|');
    if (key === lookKey) return;
    lookKey = key;
    const r = document.documentElement.style;
    r.setProperty('--accent', st.highlightColor);
    r.setProperty('--on-accent', luminance(st.highlightColor) > 0.45 ? '#12152A' : '#FFFFFF');
    r.setProperty('--tv-bg', st.bgColor);
    r.setProperty('--tv-fg', st.textColor);
    r.setProperty('--pivot', st.pivotPos + '%');
    r.setProperty('--mirror-font', FONT_CSS[st.font] || FONT_CSS.sans);
    r.setProperty('--mirror-weight', st.bold ? '700' : '500');
    mirrorText = null; // force re-measure
  }

  let mirrorText = null;
  function renderMirror(s) {
    const m = $('#mirror');
    m.classList.toggle('paused', !s.playing);
    const text = s.chunkText || '';
    $('#mirrorIdle').classList.toggle('hidden', !!text);
    const w = $('#mirrorWord');
    w.classList.toggle('hidden', !text);
    if (!text || text === mirrorText) return;
    mirrorText = text;
    const p = E.orp(text);
    const [l, c, r] = w.children;
    l.textContent = text.slice(0, p); c.textContent = text.slice(p, p + 1); r.textContent = text.slice(p + 1);
    // fit long chunks: shrink font so the whole chunk stays inside the mirror
    w.style.fontSize = '';
    const pivotX = m.clientWidth * (s.settings.pivotPos / 100);
    let lw = l.getBoundingClientRect().width, cw = c.getBoundingClientRect().width, rw = r.getBoundingClientRect().width;
    const room = Math.min(pivotX - 16, m.clientWidth - pivotX - 16);
    const need = Math.max(lw + cw / 2, rw + cw / 2);
    if (need > room) {
      const k = room / need;
      w.style.fontSize = Math.max(18, 46 * k) + 'px';
      lw *= k; cw *= k;
    }
    w.style.transform = `translateX(${pivotX - lw - cw / 2}px)`;
  }
  window.addEventListener('resize', () => { mirrorText = null; if (server) renderMirror(server); });

  // ---------------- rendering ----------------
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function renderChapter(ci) {
    if (!book) return;
    ci = Math.max(0, Math.min(ci, book.chapters.length - 1));
    const ch = book.chapters[ci];
    let i = book.chapterStarts[ci];
    spanBase = i;
    const html = [`<h2>${esc(ch.title)}</h2>`];
    for (const words of ch.paragraphs) {
      html.push('<p>');
      for (const w of words) { html.push(`<span data-i="${i}">${esc(w)}</span> `); i++; }
      html.push('</p>');
    }
    const el = $('#text');
    el.innerHTML = html.join('');
    spans = Array.from(el.getElementsByTagName('span'));
    highlighted = [];
    readUpTo = 0;
    renderedChapter = ci;
    $('#chapterSel').value = String(ci);
    $('#page').scrollTop = 0;
    if (server) markRead(server.index);
  }

  let readUpTo = -1;
  function markRead(index) {
    // dim words before the cursor in this chapter
    const upto = Math.min(spans.length, Math.max(0, index - spanBase));
    if (readUpTo > upto) for (let k = upto; k < Math.min(readUpTo, spans.length); k++) spans[k].classList.remove('read');
    for (let k = Math.max(0, readUpTo); k < upto; k++) spans[k].classList.add('read');
    readUpTo = upto;
  }

  function highlight(start, end) {
    for (const s of highlighted) s.classList.remove('cur', 'first');
    highlighted = [];
    if (end <= start) end = start + 1;
    for (let i = start; i < end; i++) {
      const s = spans[i - spanBase];
      if (s) { s.classList.add('cur'); highlighted.push(s); }
    }
    if (highlighted[0]) highlighted[0].classList.add('first');
    if (renderedChapter >= 0) {
      readUpTo = Math.min(readUpTo, spans.length);
      markRead(start);
    }
  }

  function scrollToCursor(smooth) {
    const el = highlighted[0];
    if (!el) return;
    const page = $('#page');
    const r = el.getBoundingClientRect(), pr = page.getBoundingClientRect();
    const rel = r.top - pr.top;
    if (rel < pr.height * 0.2 || rel > pr.height * 0.6) {
      page.scrollTo({ top: page.scrollTop + rel - pr.height * 0.35, behavior: smooth ? 'smooth' : 'auto' });
      programmaticScrollUntil = Date.now() + 700;
    }
  }

  // ---------------- user scroll / follow ----------------
  let programmaticScrollUntil = 0;
  const userScrolled = () => {
    lastUserScroll = Date.now();
    if (following) { following = false; $('#follow').classList.remove('hidden'); }
  };
  $('#page').addEventListener('touchmove', userScrolled, { passive: true });
  $('#page').addEventListener('wheel', userScrolled, { passive: true });
  $('#follow').onclick = () => {
    following = true; $('#follow').classList.add('hidden');
    if (server && book) {
      if (server.chapter !== renderedChapter) renderChapter(server.chapter);
      highlight(server.index, server.chunkEnd);
      scrollToCursor(true);
    }
  };

  // tap a word -> move the reading place there
  $('#text').addEventListener('click', (e) => {
    const s = e.target.closest('span[data-i]');
    if (!s) return;
    const i = +s.dataset.i;
    following = true; $('#follow').classList.add('hidden');
    highlight(i, i + 1);
    send({ cmd: 'seek', index: i });
  });

  $('#chapterSel').onchange = (e) => {
    const ci = +e.target.value;
    following = false; $('#follow').classList.remove('hidden');
    renderChapter(ci);
    if (server) highlight(server.index, server.chunkEnd);
  };

  // ---------------- transport ----------------
  $('#btnPlay').onclick = () => send({ cmd: 'toggle' });
  document.querySelectorAll('[data-jump]').forEach((b) => {
    b.onclick = () => {
      following = true; $('#follow').classList.add('hidden');
      send({ cmd: 'jump', delta: +b.dataset.jump, unit: b.dataset.unit });
    };
  });
  const bumpWpm = (d) => {
    if (!server) return;
    const w = Math.max(50, Math.min(1500, server.settings.wpm + d));
    server.settings.wpm = w;
    $('#wpmValue').textContent = w;
    sendSettings({ wpm: w });
  };
  $('#wpmDown').onclick = () => bumpWpm(-25);
  $('#wpmUp').onclick = () => bumpWpm(25);

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); send({ cmd: 'toggle' }); }
    else if (e.code === 'ArrowLeft') send({ cmd: 'jump', delta: -1, unit: e.shiftKey ? 'paragraph' : 'sentence' });
    else if (e.code === 'ArrowRight') send({ cmd: 'jump', delta: 1, unit: e.shiftKey ? 'paragraph' : 'sentence' });
    else if (e.code === 'ArrowUp') { e.preventDefault(); bumpWpm(25); }
    else if (e.code === 'ArrowDown') { e.preventDefault(); bumpWpm(-25); }
  });

  // scrubber
  const scrub = $('#scrub');
  let scrubbing = false;
  function updateScrub() {
    const total = book ? book.total : 0;
    scrub.max = Math.max(0, total - 1);
    if (!scrubbing && server) scrub.value = server.index;
    const i = scrubbing ? +scrub.value : (server ? server.index : 0);
    const frac = total > 1 ? i / (total - 1) : 0;
    scrub.style.setProperty('--fill', frac * 100 + '%');
    $('#posLabel').textContent = total ? `${Math.round(frac * 100)}%` : '';
    $('#chapterLabel').textContent = book ? book.chapters[E.chapterOf(book, i)].title : '';
  }
  scrub.addEventListener('input', () => {
    scrubbing = true;
    if (!book) return;
    updateScrub();
  });
  scrub.addEventListener('change', () => {
    scrubbing = false;
    following = true; $('#follow').classList.add('hidden');
    send({ cmd: 'seek', index: +scrub.value });
  });

  // ---------------- settings ----------------
  const DEFAULTS = E.DEFAULTS;
  const FIELDS = [
    { group: 'Speed' },
    { key: 'wpm', label: 'Words a minute', type: 'range', min: 50, max: 1500, step: 10 },
    { key: 'rampUp', label: 'Start slower after a pause', type: 'toggle' },
    { group: 'How much to show at once', note: 'Words are grouped until either limit is reached. Longer words are split with a hyphen.' },
    { key: 'wordsPerFlash', label: 'Words per flash', type: 'range', min: 1, max: 8, step: 1 },
    { key: 'maxChars', label: 'Characters per flash', type: 'range', min: 5, max: 60, step: 1 },
    { group: 'Pauses', note: 'How long to linger, as a multiple of one word’s time.' },
    { key: 'sentencePause', label: 'End of a sentence', type: 'range', min: 1, max: 5, step: 0.1, unit: '×' },
    { key: 'commaPause', label: 'Comma or semicolon', type: 'range', min: 1, max: 4, step: 0.1, unit: '×' },
    { key: 'paragraphPause', label: 'Extra at end of a paragraph', type: 'range', min: 0, max: 6, step: 0.1, unit: '×' },
    { group: 'Text', note: 'Words too wide for the screen are shrunk to fit.' },
    { key: 'fontSize', label: 'Size on the TV', type: 'range', min: 20, max: 400, step: 2 },
    { key: 'font', label: 'Typeface', type: 'seg', options: [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']] },
    { key: 'bold', label: 'Bold', type: 'toggle' },
    { group: 'Colors' },
    { key: 'highlightColor', label: 'Focus letter', type: 'color' },
    { key: 'textColor', label: 'Text', type: 'color' },
    { key: 'bgColor', label: 'Background', type: 'color' },
    { group: 'Layout' },
    { key: 'pivotPos', label: 'Focus point from the left', type: 'range', min: 15, max: 85, step: 1, unit: '%' },
    { key: 'verticalOffset', label: 'Move up or down', type: 'range', min: -45, max: 45, step: 1, unit: '%' },
    { key: 'showGuides', label: 'Guide lines', type: 'toggle' },
    { key: 'showContext', label: 'Nearby words underneath', type: 'toggle' },
    { key: 'showProgress', label: 'Progress bar and chapter', type: 'toggle' },
  ];
  const inputs = {};
  const touched = {};
  const fmt = (f, v) => (f.step < 1 ? (+v).toFixed(1) : v) + (f.unit || '');
  const fillOf = (f, v) => ((v - f.min) / (f.max - f.min)) * 100 + '%';

  function buildSettingsForm() {
    const form = $('#settingsForm');
    for (const f of FIELDS) {
      if (TABLET && f.key === 'fontSize') continue; // the reading view has its own size buttons
      if (f.group) {
        const g = document.createElement('h3'); g.className = 'group'; g.textContent = f.group; form.appendChild(g);
        if (f.note) { const n = document.createElement('p'); n.className = 'groupNote'; n.textContent = f.note; form.appendChild(n); }
        continue;
      }
      const d = document.createElement('div');
      const id = 'set-' + f.key;
      d.className = 'field' + (f.type === 'toggle' || f.type === 'color' ? ' row' : '');
      let input, get, set;
      if (f.type === 'range') {
        d.innerHTML = `<label for="${id}">${f.label}<b></b></label><input id="${id}" type="range" min="${f.min}" max="${f.max}" step="${f.step}">`;
        input = d.querySelector('input');
        get = () => +input.value;
        set = (v) => { input.value = v; };
      } else if (f.type === 'seg') {
        d.innerHTML = `<label>${f.label}</label><div class="seg" role="radiogroup">${f.options
          .map(([v, t]) => `<button type="button" role="radio" data-v="${v}">${t}</button>`).join('')}</div>`;
        let val = null;
        get = () => val;
        set = (v) => { val = v; d.querySelectorAll('.seg button').forEach((b) => {
          b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-checked', b.dataset.v === v); }); };
        d.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { set(b.dataset.v); handler(); }));
      } else if (f.type === 'color') {
        d.innerHTML = `<label for="${id}">${f.label}</label><span class="swatch"><input id="${id}" type="color"></span>`;
        input = d.querySelector('input');
        const sw = d.querySelector('.swatch');
        get = () => input.value;
        set = (v) => { input.value = String(v).toLowerCase().slice(0, 7); sw.style.background = input.value; };
        input.addEventListener('input', () => (sw.style.background = input.value));
      } else {
        d.innerHTML = `<label for="${id}">${f.label}</label><span class="switch"><input id="${id}" type="checkbox" role="switch"><i></i></span>`;
        input = d.querySelector('input');
        get = () => input.checked;
        set = (v) => { input.checked = !!v; };
      }
      const show = (v) => {
        const b = d.querySelector('label b'); if (b) b.textContent = fmt(f, v);
        if (f.type === 'range') input.style.setProperty('--fill', fillOf(f, v));
      };
      function handler() {
        touched[f.key] = Date.now();
        show(get());
        sendSettings({ [f.key]: get() });
      }
      if (input) { input.addEventListener('input', handler); if (f.type !== 'range') input.addEventListener('change', handler); }
      inputs[f.key] = { f, set, show };
      form.appendChild(d);
    }
  }

  function syncSettingsForm(s) {
    for (const k in inputs) {
      if (!(k in s)) continue;
      if (touched[k] && Date.now() - touched[k] < 800) continue;
      inputs[k].set(s[k]);
      inputs[k].show(s[k]);
    }
  }

  let pendingSettings = {}, settingsTimer = null;
  function sendSettings(o) {
    Object.assign(pendingSettings, o);
    if (settingsTimer) return;
    settingsTimer = setTimeout(() => {
      send({ cmd: 'settings', settings: pendingSettings });
      pendingSettings = {}; settingsTimer = null;
    }, 70);
  }
  $('#resetSettings').onclick = () => {
    const d = { ...DEFAULTS };
    if (server) d.wpm = server.settings.wpm; // keep current speed
    for (const k in touched) delete touched[k];
    sendSettings(d);
  };

  // ---------------- drawers ----------------
  let lastFocus = null;
  const openDrawer = (id) => {
    lastFocus = document.activeElement;
    document.querySelectorAll('.drawer').forEach((d) => d.classList.toggle('hidden', d.id !== id));
    $('#scrim').classList.remove('hidden');
    if (id === 'library') refreshLibrary();
    $('#' + id + ' .close').focus();
  };
  const closeDrawers = () => {
    if ($('#scrim').classList.contains('hidden')) return;
    document.querySelectorAll('.drawer').forEach((d) => d.classList.add('hidden'));
    $('#scrim').classList.add('hidden');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  };
  $('#btnLibrary').onclick = () => openDrawer('library');
  $('#btnSettings').onclick = () => openDrawer('settings');
  $('#scrim').onclick = closeDrawers;
  document.querySelectorAll('.drawer .close').forEach((b) => (b.onclick = closeDrawers));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (Stage.isOpen()) Stage.close(); else closeDrawers(); } });

  // ---------------- library ----------------
  const ok = async (r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  const api = TABLET ? window.LocalBooks : {
    list: async () => ok(await fetch('/api/books')),
    get: async (id) => ok(await fetch(`/api/books/${id}`)),
    add: (b, words, onProgress) => upload(b, onProgress),
    remove: async (id) => ok(await fetch(`/api/books/${id}`, { method: 'DELETE' })),
  };
  async function refreshLibrary() {
    let list = [];
    try { list = await api.list(); } catch (e) { return; }
    const ul = $('#bookList');
    if (!list.length) { ul.innerHTML = '<li class="none">Books you add appear here.</li>'; return; }
    list.sort((a, b) => b.added - a.added);
    ul.innerHTML = list.map((b) => {
      const pct = b.words > 1 ? Math.round((b.position / (b.words - 1)) * 100) : 0;
      const active = server && server.bookId === b.id;
      const mins = Math.max(1, Math.round(((b.words - b.position) / ((server && server.settings.wpm) || 300))));
      const left = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min left` : `${mins} min left`;
      return `<li class="${active ? 'active' : ''}">
        <div class="bt">${esc(b.title)}</div>
        ${b.author ? `<div class="au">${esc(b.author)}</div>` : ''}
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="facts"><span>${pct}% read</span><span>${left}</span><span>${(b.format || '').toUpperCase()}</span></div>
        <div class="acts">
          ${active ? '' : `<button class="open" data-open="${b.id}">Read</button>`}
          <button class="del" data-del="${b.id}">Delete</button>
        </div></li>`;
    }).join('');
    ul.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => {
      send({ cmd: 'open', bookId: b.dataset.open });
      closeDrawers();
    }));
    ul.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!confirm(`Delete this book from ${TABLET ? 'this tablet' : 'the TV'}? Your place in it is deleted too.`)) return;
      const id = b.dataset.del;
      if (player.book && player.book.id === id) player.stop();
      try { await api.remove(id); } catch (e) { setStatus('Couldn’t delete that book.', true); return; }
      if (TABLET && wantedId === id) { wantedId = null; saved.set('last', null); player.unload(); }
      refreshLibrary();
    }));
  }

  const setStatus = (t, err) => document.querySelectorAll('.uploadStatus').forEach((el) => {
    el.textContent = t; el.classList.toggle('err', !!err);
  });

  document.querySelectorAll('.fileInput').forEach((inp) => inp.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    let lastId = null;
    for (const file of files) {
      try {
        setStatus(`Reading ${file.name}`);
        const parsed = await P.parseFile(file, (f) => setStatus(`Reading ${file.name}: ${Math.round(f * 100)}%`));
        const words = parsed.chapters.reduce((n, c) => n + c.paragraphs.reduce((m, p) => m + P.tokenize(p).length, 0), 0);
        if (!words) throw new Error('No text found in this file. Scanned PDFs (images of pages) can’t be read.');
        const meta = await api.add(parsed, words, (f) => setStatus(`Sending “${parsed.title}” to the TV: ${Math.round(f * 100)}%`));
        lastId = meta.id;
        setStatus(`Added “${meta.title}”, ${words.toLocaleString()} words.`);
      } catch (err) {
        console.error(err);
        setStatus(`Couldn’t add ${file.name}. ${err.message || err}`, true);
      }
      refreshLibrary();
    }
    if (lastId && (!server || !server.bookId)) { send({ cmd: 'open', bookId: lastId }); closeDrawers(); }
  }));

  function upload(obj, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/books');
      xhr.setRequestHeader('Content-Type', 'application/json; charset=utf-8');
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        let j = {}; try { j = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
        if (xhr.status === 200) resolve(j); else reject(new Error(j.error || 'The TV refused the upload (HTTP ' + xhr.status + ').'));
      };
      xhr.onerror = () => reject(new Error('Lost connection to the TV.'));
      xhr.send(JSON.stringify(obj));
    });
  }

  // ---------------- offline (home-screen copy) ----------------
  async function offlineReady() {
    const c = $('#conn'), say = (t, on) => { c.querySelector('span').textContent = t; c.classList.toggle('on', !!on); };
    const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    $('#install').classList.toggle('hidden', !!installed);
    if (!navigator.serviceWorker) { say('Won’t open offline'); return; }
    say('Saving for offline');
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      say('Ready offline', true);
    } catch (e) { console.error(e); say('Not saved for offline'); }
  }

  // ---------------- boot ----------------
  buildSettingsForm();
  showMode();
  if (TABLET) {
    document.querySelectorAll('[data-tablet]').forEach((n) => { n.textContent = n.dataset.tablet; });
    player.settings = E.mergeSettings(E.DEFAULTS, saved.get('settings'));
    const last = saved.get('last');
    if (last) openHere(last, api.place(last)); else player.unload();
    offlineReady();
  } else connect();
  if (location.hash === '#library' || location.hash === '#settings') openDrawer(location.hash.slice(1));
})();
