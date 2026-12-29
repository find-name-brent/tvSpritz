// Generates tools/parity-expected.json: paragraphs as the browser uploads them (normalized),
// plus the browser's token list. ParityTest.kt checks Tokenizer.kt produces identical tokens.
const fs = require('fs');
const path = require('path');
const P = require('../app/src/main/assets/web/parsers.js');
const E = require('../app/src/main/assets/web/engine.js');
const samples = [
  'Hello,   world!  This is\ta test.',
  '“Quoted,” she said — and left…   Then: non-breaking thin　ideographic.',
  '  leading and trailing  ',
  'Mr. Smith went to Washington. He said "Hi!" (Then he left.)',
  'supercalifragilisticexpialidocious antidisestablishmentarianism',
  'line\nbreaks\r\nand separators﻿bom',
  '',
  'Ünïcödé wörds — naïve café; résumé: déjà-vu.',
];
const txt = fs.readFileSync(path.join(__dirname, 'sample.txt'), 'utf8');
const book = P.parseTxtString(txt, 'sample.txt');
// every flash of the sample book, with its focus letter and time on screen
const flashes = [{}, { wordsPerFlash: 3, maxChars: 20, wpm: 430 }, { wordsPerFlash: 8, maxChars: 60, wpm: 777, rampUp: false }, { maxChars: 5 }].map((o) => {
  const s = E.mergeSettings(E.DEFAULTS, o), b = E.buildBook(book), list = [];
  for (let i = 0, part = 0, n = 0; i < b.total; n++) {
    const c = E.chunkAt(b, i, part, s.wordsPerFlash, s.maxChars);
    list.push([c.start, c.end, c.text, E.orp(c.text), E.delayMs(b, c, s, n)]);
    if (c.part < c.partCount - 1) part++; else { i = c.end; part = 0; }
  }
  return { settings: s, list };
});
const out = {
  flashes,
  samples: samples.map((s) => ({ raw: s, normalized: P.normalize(s), tokens: P.tokenize(s) })),
  book: { chapters: book.chapters, total: book.chapters.reduce((n, c) => n + c.paragraphs.reduce((m, p) => m + P.tokenize(p).length, 0), 0) },
};
fs.writeFileSync(path.join(__dirname, 'parity-expected.json'), JSON.stringify(out, null, 1));
console.log('samples', samples.length, 'chapters', book.chapters.length, 'words', out.book.total);
