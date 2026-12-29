// node --test tools/
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../app/src/main/assets/web/engine.js');
const mk = (...paras) => E.buildBook({ id: 'b', title: 'T', chapters: [{ title: 'c', paragraphs: paras }] });
const S = (o) => ({ ...E.DEFAULTS, ...o });

test('boundaries match ReaderTest.kt', () => {
  const b = E.buildBook({ chapters: [{ title: 'one', paragraphs: ['A b. C d!', '', 'E f'] }, { title: 'two', paragraphs: ['G "h." I'] }] });
  assert.equal(b.total, 9);
  assert.deepEqual(b.paraStarts, [0, 4, 6]);
  assert.deepEqual(b.chapterStarts, [0, 6]);
  assert.deepEqual(b.sentenceStarts, [0, 2, 4, 6, 8]);
});
test('jumps match ReaderTest.kt', () => {
  const b = mk('One two three. Four five six. Seven eight.', 'Nine ten.');
  assert.equal(E.jump(b, 0, 1, 'sentence'), 3);
  assert.equal(E.jump(b, 0, 1, 'paragraph'), 8);
  assert.equal(E.jump(b, 5, -1, 'sentence'), 3);
  assert.equal(E.jump(b, 3, -1, 'sentence'), 0);
});
test('chunks and long words', () => {
  const b = mk('aa bb cc dd ee. ff gg', 'hh');
  assert.equal(E.chunkAt(b, 0, 0, 5, 7).text, 'aa bb');
  assert.equal(E.chunkAt(b, 3, 0, 5, 40).text, 'dd ee.');
  assert.equal(E.chunkAt(b, 5, 0, 5, 40).text, 'ff gg');
  const l = mk('x supercalifragilistic y');
  assert.equal(E.chunkAt(l, 1, 0, 1, 8).text, 'superca-');
  assert.equal(E.chunkAt(l, 1, 2, 1, 8).text, 'listic');
});
test('timing', () => {
  const b = mk('Hello, world. Again', 'Para');
  const s = S({ wpm: 600, rampUp: false });
  const d = (i) => E.delayMs(b, E.chunkAt(b, i, 0, 1, 20), s, 10);
  assert.deepEqual([d(0), d(1), d(2)], [150, 220, 300]);
});

function clock() {
  let now = 0, q = [], id = 0;
  return {
    set: (f, ms) => { q.push({ id: ++id, f, at: now + ms }); return id; },
    clear: (i) => { q = q.filter((x) => x.id !== i); },
    run(ms) { const end = now + ms; for (;;) { q.sort((a, b) => a.at - b.at); if (!q[0] || q[0].at > end) break; const x = q.shift(); now = x.at; x.f(); } now = end; },
    pending: () => q.length,
  };
}
function player(...paras) {
  const c = clock(), saves = [];
  const p = new E.Player({ onState() {}, onPlace: (i, force) => saves.push([i, force]), setTimer: c.set, clearTimer: c.clear });
  p.settings = S({ wpm: 600, rampUp: false, wordsPerFlash: 1 });
  p.load(mk(...paras), 0);
  return { c, p, saves };
}
test('player advances, pauses, and stops at the end', () => {
  const { c, p, saves } = player('a b c d');
  p.toggle(); c.run(100); assert.equal(p.state().index, 1);
  p.toggle(); c.run(5000); assert.equal(p.state().index, 1);
  assert.deepEqual(saves.at(-1), [1, true]);
  p.toggle(); c.run(5000);
  assert.equal(p.state().playing, false); assert.equal(p.state().index, 3); assert.equal(c.pending(), 0);
  p.toggle(); assert.equal(p.state().index, 0); // play again restarts
});
test('seeking while playing keeps a single timer', () => {
  const { c, p } = player('a b c d e f');
  p.toggle(); p.seek(2); p.seek(3); assert.equal(c.pending(), 1);
  c.run(100); assert.equal(p.state().index, 4);
});
test('saved place past the end is clamped; loading does not save', () => {
  const { p, saves } = player('a b c');
  saves.length = 0; p.load(mk('a b c'), 999);
  assert.equal(p.state().index, 2); assert.equal(saves.length, 0);
});
test('stop is silent; settings are clamped', () => {
  const { p, saves } = player('a b c');
  p.toggle(); saves.length = 0; p.stop();
  assert.equal(p.playing, false); assert.equal(saves.length, 0);
  p.updateSettings({ wpm: 99999, maxChars: 1 });
  assert.equal(p.settings.wpm, 1500); assert.equal(p.settings.maxChars, 5);
});
