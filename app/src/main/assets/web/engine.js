/* The reading engine, for when the tablet does its own timing.
 * A port of Tokenizer.kt, Chunker.kt, Timing.kt and ReaderEngine.kt: keep them in step
 * (tools/parity.js writes a fixture from this file that ReaderTest.kt checks).
 */
(function (root) {
  'use strict';
  const P = typeof module !== 'undefined' && module.exports ? require('./parsers.js') : root.Parsers;

  const DEFAULTS = {
    wpm: 300, fontSize: 300, wordsPerFlash: 1, maxChars: 16, sentencePause: 2.2, commaPause: 1.5,
    paragraphPause: 2.0, rampUp: true, highlightColor: '#FF3B30', textColor: '#F2F2F2', bgColor: '#000000',
    font: 'sans', bold: false, verticalOffset: 0, pivotPos: 45, showGuides: true, showContext: false, showProgress: true,
  };
  const RANGES = {
    wpm: [50, 1500], fontSize: [20, 400], wordsPerFlash: [1, 8], maxChars: [5, 60], sentencePause: [1, 5],
    commaPause: [1, 4], paragraphPause: [0, 6], verticalOffset: [-45, 45], pivotPos: [15, 85],
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function mergeSettings(base, o) {
    const s = { ...base };
    for (const k in DEFAULTS) if (o && k in o) s[k] = RANGES[k] ? clamp(+o[k], ...RANGES[k]) : o[k];
    return s;
  }

  // ---------------- text ----------------
  const CLOSERS = '"\'”’)]»*_';
  function endsWith(w, marks) {
    let i = w.length - 1;
    while (i >= 0 && CLOSERS.includes(w[i])) i--;
    return i >= 0 && marks.includes(w[i]);
  }
  const endsSentence = (w) => endsWith(w, '.!?…');
  const endsClause = (w) => endsWith(w, ',;:—–');

  /** Stored book JSON -> words with global indices. Empty paragraphs are skipped. */
  function buildBook(j) {
    const words = [], paraStarts = [], chapterStarts = [], sentenceStarts = [];
    const chapters = j.chapters.map((c) => {
      chapterStarts.push(words.length);
      const paragraphs = [];
      for (const p of c.paragraphs) {
        const w = P.tokenize(p);
        if (!w.length) continue;
        paragraphs.push(w);
        paraStarts.push(words.length);
        w.forEach((x, k) => {
          if (k === 0 || endsSentence(w[k - 1])) sentenceStarts.push(words.length);
          words.push(x);
        });
      }
      return { title: c.title, paragraphs };
    });
    return { id: j.id, title: j.title, author: j.author, chapters, words, paraStarts, chapterStarts, sentenceStarts, total: words.length };
  }

  /** Position in sorted arr of the last element <= i, or -1. */
  function floorIdx(arr, i) {
    let lo = 0, hi = arr.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m] <= i) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  const chapterOf = (b, i) => Math.max(0, floorIdx(b.chapterStarts, i));
  function paragraphEnd(b, i) {
    const p = floorIdx(b.paraStarts, i);
    return p + 1 < b.paraStarts.length ? b.paraStarts[p + 1] : b.total;
  }

  function jump(b, i, delta, unit) {
    const arr = { sentence: b.sentenceStarts, paragraph: b.paraStarts, chapter: b.chapterStarts }[unit];
    if (!arr || !arr.length) return i;
    let k = Math.max(0, floorIdx(arr, i));
    // going back from mid-unit first returns to the unit's start
    if (delta < 0) k = Math.max(0, k + delta + (i - arr[k] > 1 ? 1 : 0));
    else k = Math.min(arr.length - 1, k + delta);
    return clamp(arr[k], 0, b.total - 1);
  }

  // ---------------- flashes ----------------
  function splitLong(word, max) {
    const out = [];
    let i = 0;
    while (word.length - i > max) { out.push(word.slice(i, i + max - 1) + '-'); i += max - 1; }
    out.push(word.slice(i));
    return out;
  }
  function chunkAt(b, index, part, wordsPerFlash, maxChars) {
    if (index < 0 || index >= b.total) return null;
    const max = Math.max(4, maxChars), first = b.words[index];
    if (first.length > max) {
      const pieces = splitLong(first, max), p = clamp(part, 0, pieces.length - 1);
      return { start: index, end: index + 1, text: pieces[p], part: p, partCount: pieces.length };
    }
    const stop = paragraphEnd(b, index);
    let text = first, end = index + 1;
    while (end < stop && end - index < wordsPerFlash) {
      if (endsSentence(b.words[end - 1]) || text.length + 1 + b.words[end].length > max) break;
      text += ' ' + b.words[end++];
    }
    return { start: index, end, text, part: 0, partCount: 1 };
  }

  /** Index of the letter to highlight. */
  function orp(text) {
    if (!text) return 0;
    const isLD = (c) => /[\p{L}\p{Nd}]/u.test(c);
    let lead = 0;
    while (lead < text.length - 1 && !isLD(text[lead])) lead++;
    let trail = text.length;
    while (trail > lead + 1 && !isLD(text[trail - 1])) trail--;
    const len = trail - lead;
    let idx;
    if (text.indexOf(' ') < 0) idx = len <= 1 ? 0 : len <= 5 ? 1 : len <= 9 ? 2 : len <= 13 ? 3 : 4;
    else idx = Math.floor(len * 0.35);
    let p = clamp(lead + idx, 0, text.length - 1);
    if (text[p] === ' ' && p + 1 < text.length) p++;
    return p;
  }

  const RAMP = 4;
  function delayMs(b, c, s, rampStep) {
    const base = 60000 / clamp(s.wpm, 30, 2000);
    let d = 0;
    if (c.partCount > 1) d = base * 0.9;
    else {
      for (let i = c.start; i < c.end; i++) d += base * (1 + Math.min(0.5, Math.max(0, b.words[i].length - 8) * 0.04));
      if (c.end - c.start > 1) d *= 0.9;
    }
    if (c.part === c.partCount - 1) {
      const last = b.words[c.end - 1];
      if (endsSentence(last)) d += base * (s.sentencePause - 1);
      else if (endsClause(last)) d += base * (s.commaPause - 1);
      if (paragraphEnd(b, c.end - 1) === c.end) d += base * s.paragraphPause;
    }
    if (s.rampUp && rampStep < RAMP) d *= 1 + (RAMP - rampStep) * 0.25;
    return Math.max(20, Math.trunc(d));
  }

  // ---------------- playback ----------------
  /** onState(state) on every change; onPlace(index, force) when the place should be saved. */
  class Player {
    constructor({ onState, onPlace, setTimer, clearTimer }) {
      this.onState = onState; this.onPlace = onPlace;
      this.setTimer = setTimer || ((f, ms) => setTimeout(f, ms));
      this.clearTimer = clearTimer || ((t) => clearTimeout(t));
      this.settings = { ...DEFAULTS };
      this.book = null; this.chunk = null; this.index = 0; this.part = 0;
      this.playing = false; this.ramp = 0; this.timer = null;
    }
    emit() { this.onState(this.state()); }
    rebuild() { this.chunk = this.book && chunkAt(this.book, this.index, this.part, this.settings.wordsPerFlash, this.settings.maxChars); }
    load(book, index) {
      this.stop();
      this.book = book; this.part = 0;
      this.index = clamp(index || 0, 0, Math.max(0, book.total - 1));
      this.rebuild(); this.emit();
    }
    unload() { this.stop(); this.book = this.chunk = null; this.index = 0; this.emit(); }
    /** Stop without saving or announcing. */
    stop() { this.playing = false; this.clearTimer(this.timer); this.timer = null; }
    schedule() {
      this.clearTimer(this.timer);
      this.timer = this.setTimer(() => this.step(), delayMs(this.book, this.chunk, this.settings, this.ramp));
    }
    play() {
      if (!this.chunk || this.playing) return;
      if (this.index >= this.book.total - 1 && this.chunk.end === this.book.total) { this.index = 0; this.part = 0; this.rebuild(); }
      this.playing = true; this.ramp = 0;
      this.schedule(); this.emit();
    }
    pause() {
      if (!this.playing) return;
      this.stop(); this.onPlace(this.index, true); this.emit();
    }
    toggle() { if (this.playing) this.pause(); else this.play(); }
    seek(i) {
      if (!this.chunk) return;
      this.index = clamp(i, 0, this.book.total - 1); this.part = 0; this.rebuild();
      if (this.playing) { this.ramp = 0; this.schedule(); }
      this.onPlace(this.index, true); this.emit();
    }
    jump(delta, unit) { if (this.chunk) this.seek(jump(this.book, this.index, delta, unit)); }
    updateSettings(o) {
      this.settings = mergeSettings(this.settings, o);
      if (this.chunk && this.chunk.partCount > 1) this.part = 0;
      this.rebuild(); this.emit();
    }
    step() {
      if (!this.playing) return;
      const c = this.chunk;
      const more = c.part < c.partCount - 1;
      if (!more && c.end >= this.book.total) { this.pause(); return; }
      if (more) this.part++; else { this.index = c.end; this.part = 0; }
      this.ramp++;
      this.rebuild(); this.onPlace(this.index, false); this.schedule(); this.emit();
    }
    /** Same shape as the TV's state message. */
    state() {
      const b = this.book, c = this.chunk;
      return {
        type: 'state', bookId: b ? b.id : null, title: b ? b.title : '', index: this.index,
        chunkEnd: c ? c.end : this.index, chunkText: c ? c.text : '', playing: this.playing,
        total: b ? b.total : 0, chapter: b ? chapterOf(b, this.index) : 0, settings: this.settings,
      };
    }
  }

  const api = { DEFAULTS, mergeSettings, buildBook, chapterOf, jump, chunkAt, delayMs, orp, Player };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
