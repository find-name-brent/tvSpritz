/* The full-screen reading view. Draws whatever state it is given; it does no timing itself. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const E = window.Engine;
  const FONT = { sans: 'var(--ui)', serif: 'var(--book)', mono: 'ui-monospace, Menlo, monospace' };
  const el = $('#stage'), word = $('#stageWord'), ctx = $('#stageCtx');
  let last = null, lock = null, handlers = {};
  let size = 11; // percent of the screen's shorter side; belongs to this tablet, not the TV
  try { size = +localStorage.getItem('stageSize') || size; } catch (e) { /* private mode */ }

  const isOpen = () => !el.classList.contains('hidden');
  function fill(node, parts) { parts.forEach((t, i) => { node.children[i].textContent = t; }); }

  function render(s, book) {
    last = [s, book];
    if (!isOpen() || !book || !s.chunkText) return;
    const st = s.settings, W = el.clientWidth, H = el.clientHeight;
    const px = Math.min(W, H) * size / 100, pivot = W * st.pivotPos / 100;
    const centre = Math.min(H - px, Math.max(px, H / 2 + H * st.verticalOffset / 100));
    el.classList.toggle('paused', !s.playing);
    el.style.setProperty('--px', px + 'px');
    el.style.setProperty('--y', centre + 'px');
    el.style.fontFamily = FONT[st.font] || FONT.sans;
    $('#stageGuides').classList.toggle('hidden', !st.showGuides);

    const text = s.chunkText, p = E.orp(text);
    fill(word, [text.slice(0, p), text[p], text.slice(p + 1)]);
    word.style.fontSize = px + 'px';
    word.style.fontWeight = st.bold ? 700 : 500;
    let [l, c, r] = Array.from(word.children, (n) => n.getBoundingClientRect().width);
    // shrink anything that would run off either edge; the focus letter stays put (as Fit.kt)
    const edge = W * 0.03;
    const k = Math.min(1, (pivot - edge) / (l + c / 2), (W - edge - pivot) / (r + c / 2));
    if (k < 1) { word.style.fontSize = px * k + 'px'; l *= k; c *= k; }
    word.style.transform = `translate(${pivot - l - c / 2}px, -50%)`;

    ctx.classList.toggle('hidden', !st.showContext);
    if (st.showContext) {
      const w = book.words, join = (a, b) => w.slice(Math.max(0, a), b).join(' ');
      fill(ctx, [join(s.index - 6, s.index) + ' ', join(s.index, s.chunkEnd), ' ' + join(s.chunkEnd, s.chunkEnd + 6)]);
      const [cl, cc] = Array.from(ctx.children, (n) => n.getBoundingClientRect().width);
      ctx.style.transform = `translateX(${pivot - cl - cc / 2}px)`;
    }
    $('#stageFoot').classList.toggle('hidden', !st.showProgress);
    const frac = book.total > 1 ? s.index / (book.total - 1) : 0;
    $('#stageChapter').textContent = book.chapters[s.chapter] ? book.chapters[s.chapter].title : '';
    $('#stagePct').textContent = `${Math.floor(frac * 100)}%  ·  ${st.wpm} wpm`;
    $('#stageBar').style.width = frac * 100 + '%';
    $('#stageTap').setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    keepAwake(s.playing);
  }

  // Only secure pages may hold the screen on, so on the stick's page this does nothing.
  async function keepAwake(on) {
    if (!navigator.wakeLock) return;
    if (!on) { if (lock && lock.release) lock.release().catch(() => {}); lock = null; return; }
    if (lock) return;
    lock = {};
    try {
      const l = await navigator.wakeLock.request('screen');
      if (!lock) { l.release().catch(() => {}); return; }
      lock = l;
      l.addEventListener('release', () => { if (lock === l) lock = null; });
    } catch (e) { lock = null; }
  }

  function open() {
    if (isOpen()) return;
    el.classList.remove('hidden');
    $('#stageTap').focus({ preventScroll: true });
    if (last) render(...last);
  }
  function close() {
    if (!isOpen()) return;
    el.classList.add('hidden');
    keepAwake(false);
    if (handlers.onClose) handlers.onClose();
  }
  function resize(by) {
    size = Math.max(4, Math.min(40, size + by));
    try { localStorage.setItem('stageSize', size); } catch (e) { /* private mode */ }
    if (last) render(...last);
  }
  $('#stageTap').onclick = () => handlers.onTap && handlers.onTap();
  $('#stageClose').onclick = close;
  $('#stageSmaller').onclick = () => resize(-1);
  $('#stageLarger').onclick = () => resize(1);
  window.addEventListener('resize', () => last && render(...last));

  window.Stage = { open, close, isOpen, render, on: (h) => { handlers = h; } };
})();
