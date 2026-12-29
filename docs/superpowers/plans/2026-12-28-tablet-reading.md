# Tablet reading plan

**Goal:** read on the tablet with or without the TV. **Spec:** ../specs/2026-12-28-tablet-reading-design.md
**Execution:** inline. The project is not a git repo, so there are no commits.

## Tasks
- [x] 1. `web/engine.js`: JS port of Tokenizer/Chunker/Timing/jump plus `Player` (same state shape as the TV's).
      Tests: `tools/engine.test.js` (node --test); `tools/parity.js` writes chunks + delays that ReaderTest.kt must reproduce.
- [x] 2. TV: `open` accepts `quiet: true`, which does not bring the TV app to the front. Same in `mock-tv.js`, plus play/pause.
- [x] 3. `web/stage.js`: full-screen reading view. Own text size, tap = pause, close.
- [x] 4. `web/app.js`: Read on TV / Tablet / Both; routing; saving the place to the stick.
- [x] 5. `web/local.js` (IndexedDB books) + `tablet/` (sw.js, manifest, icons) + `tools/build-tablet.js` -> `dist/tablet`.
- [x] 6. GitHub Pages workflow, manual trigger only. README.
- [x] 7. Browser tests of both copies, including with the server stopped.

## Review focus
- Connection lost mid-read: tablet keeps going; the place reaches the stick on reconnect.
- TV read further meanwhile: the TV's newer place wins over an unsent older one.
- Someone presses play for the TV while in Tablet mode: tablet yields, never drags the TV back.
- iPad locked or app switched: tablet pauses instead of running on unseen.
- Long words, and a saved place past the end of the book.
