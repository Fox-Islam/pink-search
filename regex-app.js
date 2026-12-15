const $ = id => document.getElementById(id);
const view = $('view'), ctx = view.getContext('2d');
let hayImg = null, removal = null, search = null, frames = null, anim = 0, mode = 'idle';
const FADE_MS = 300, MASK_MS = 700, SWEEP_MS = 1000, LEFT_MS = 900, SEARCH_MS = 700;
const PINK = [255, 20, 147], ROWMARK = [34, 211, 238], CORE = [250, 204, 21], CLEARED = [26, 11, 19], GREEN = [74, 222, 128];
const ROWS_AT = MASK_MS, COLS_AT = ROWS_AT + SWEEP_MS, LEFT_AT = COLS_AT + SWEEP_MS, REMOVE_MS = LEFT_AT + LEFT_MS;

function readImage(source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      resolve({ el: img, canvas: c, pixels: g.getImageData(0, 0, c.width, c.height) });
    };
    img.onerror = reject;
    img.src = typeof source === 'string' ? source : URL.createObjectURL(source);
  });
}

function reset() {
  removal = null; search = null; frames = null; mode = 'idle';
  $('status').textContent = ''; $('stage').textContent = ''; $('text').hidden = true;
}

const drop = $('dropHay'), input = $('hayFile');
const take = async file => {
  if (!file) return;
  hayImg = await readImage(file); $('hayThumb').src = hayImg.el.src;
  reset(); update(); kick();
};
input.addEventListener('change', () => take(input.files[0]));
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); });

readImage('images/haystack.png').then(hay => {
  if (!hayImg) { hayImg = hay; $('hayThumb').src = hay.el.src; }
  update(); kick();
});

function update() { $('btnRemove').disabled = $('btnSearch').disabled = !hayImg; }

const removeBox = $('remove'), searchBox = $('search');
removeBox.value = DEFAULT_REMOVE; searchBox.value = DEFAULT_SEARCH;
for (const [box, button] of [[removeBox, 'btnRemove'], [searchBox, 'btnSearch']]) {
  box.addEventListener('input', () => box.classList.remove('bad'));
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && !$(button).disabled) $(button).click(); });
}

function check(box) {
  try { compile(box.value); return true; }
  catch (err) { box.classList.add('bad'); $('status').textContent = err.message; return false; }
}

$('btnRemove').addEventListener('click', () => {
  if (!check(removeBox)) return;
  removal = removeOverlap(hayImg.pixels, removeBox.value);
  search = null; $('text').hidden = true;
  frames = makeRemovalFrames(removal);
  const r = removal;
  $('status').textContent = `removed pixels matched both across and down: ${r.remaining} of ${r.pink} pink px left; ${Math.round(r.T[1] - r.T[0])} ms`;
  mode = 'remove'; anim = performance.now(); kick();
});

$('btnSearch').addEventListener('click', () => {
  if (!check(searchBox)) return;
  const { width: w, height: h } = hayImg.canvas;
  const bits = removal ? removal.left : pinkMask(hayImg.pixels);
  search = searchBothWays(bits, w, h, searchBox.value);
  search.base = removal ? frames.left : paint({ width: w, height: h }, i => bits[i] ? PINK : null);
  search.across.frame = overlay(search.base, search.across);
  search.down.frame = overlay(search.across.frame, search.down);
  const s = search, ms = Math.round(s.T[1] - s.T[0]);
  const at = p => `(${Math.round(p.x)}, ${Math.round(p.y)}) ${p.n} px`;
  $('status').textContent = `${s.rowHits.length} row matches, ${s.colHits.length} column matches on ${removal ? 'what Remove left' : 'the whole pink mask'}; ` +
    (s.spots.length ? `they cross at ${s.spots.map(at).join(', ')}` : 'they don\'t cross') + `; ${ms} ms`;
  showText(s, w, h);
  mode = 'search'; anim = performance.now(); kick();
});

function paint(r, colourOf) {
  const c = document.createElement('canvas'); c.width = r.width; c.height = r.height;
  const g = c.getContext('2d'), img = g.createImageData(r.width, r.height), d = img.data;
  for (let i = 0; i < r.width * r.height; i++) {
    const col = colourOf(i), o = i * 4;
    if (col) { d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; }
    d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

function overlay(base, marks) {
  const c = document.createElement('canvas'); c.width = base.width; c.height = base.height;
  const g = c.getContext('2d');
  g.drawImage(base, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < marks.length; i++) if (marks[i]) img.data.set(GREEN, i * 4);
  g.putImageData(img, 0, 0);
  return c;
}

function makeRemovalFrames(r) {
  const { mask, across, cores } = r;
  return {
    mask: paint(r, i => mask[i] ? PINK : null),
    across: paint(r, i => across[i] ? ROWMARK : mask[i] ? PINK : null),
    cores: paint(r, i => cores[i] ? CORE : across[i] ? ROWMARK : mask[i] ? PINK : null),
    left: paint(r, i => r.left[i] ? PINK : cores[i] ? CLEARED : null),
  };
}

function showText(s, w, h) {
  if (!s.cross) { $('text').hidden = true; return; }
  const half = 30, x = Math.round(s.cross.x), y = Math.round(s.cross.y);
  const mark = (str, a, b, hits) => {
    let out = '';
    for (let i = a; i < b; i++) out += hits(i) ? `<b>${str[i]}</b>` : str[i];
    return out;
  };
  const x0 = Math.max(0, x - half), x1 = Math.min(w, x + half), y0 = Math.max(0, y - half), y1 = Math.min(h, y + half);
  $('rowLabel').textContent = `row ${y}, x ${x0}–${x1 - 1} (green: matched)`;
  $('rowText').innerHTML = mark(s.rows[y], x0, x1, i => s.across[y * w + i]);
  $('colLabel').textContent = `column ${x}, y ${y0}–${y1 - 1}, read downwards`;
  $('colText').innerHTML = mark(s.cols[x], y0, y1, i => s.down[i * w + x]);
  $('text').hidden = false;
}

function fade(a, draw) { ctx.globalAlpha = Math.max(0, Math.min(1, a)); draw(); ctx.globalAlpha = 1; }
function sweepRows(frame, k, w, h) { const y = Math.round(h * Math.min(1, k)); if (y > 0) ctx.drawImage(frame, 0, 0, w, y, 0, 0, w, y); }
function sweepCols(frame, k, w, h) { const x = Math.round(w * Math.min(1, k)); if (x > 0) ctx.drawImage(frame, 0, 0, x, h, 0, 0, x, h); }

let frame = 0;
function kick() { if (!frame) frame = requestAnimationFrame(tick); }
function tick(now) { frame = 0; if (draw(now)) kick(); }
function setStage(text) { if ($('stage').textContent !== text) $('stage').textContent = text; }

function draw(now) {
  if (!hayImg) return false;
  const { width: w, height: h } = hayImg.canvas;
  if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const e = now - anim;

  if (mode === 'idle') { ctx.drawImage(hayImg.canvas, 0, 0); return false; }

  if (mode === 'search') {
    const s = search;
    if (e < SEARCH_MS) {
      setStage(`Search every row: /${s.re.source}/`);
      ctx.drawImage(s.base, 0, 0);
      sweepRows(s.across.frame, e / SEARCH_MS, w, h);
      return true;
    }
    if (e < 2 * SEARCH_MS) {
      setStage(`…and every column, read downwards`);
      ctx.drawImage(s.across.frame, 0, 0);
      sweepCols(s.down.frame, (e - SEARCH_MS) / SEARCH_MS, w, h);
      return true;
    }
    setStage(s.cross ? `Matches cross at (${Math.round(s.cross.x)}, ${Math.round(s.cross.y)})` : 'No crossing matches');
    ctx.drawImage(s.down.frame, 0, 0);
    return false;
  }

  const f = frames, r = removal;
  if (e < ROWS_AT) {
    setStage('Each row and column becomes a string of 0s and 1s');
    ctx.drawImage(hayImg.canvas, 0, 0);
    fade(e / FADE_MS, () => ctx.drawImage(f.mask, 0, 0));
    return true;
  }
  if (e < COLS_AT) {
    setStage(`Rows: /${removeBox.value}/ marks its matches (blue)`);
    ctx.drawImage(f.mask, 0, 0);
    sweepRows(f.across, (e - ROWS_AT) / SWEEP_MS, w, h);
    return true;
  }
  if (e < LEFT_AT) {
    setStage(`Columns: where /${removeBox.value}/ matches downwards too, the pixel is in both (yellow)`);
    ctx.drawImage(f.across, 0, 0);
    sweepCols(f.cores, (e - COLS_AT) / SWEEP_MS, w, h);
    return true;
  }
  setStage(`Remove the yellow pixels: ${r.remaining} px of pink left. Now Search.`);
  ctx.drawImage(f.cores, 0, 0);
  fade((e - LEFT_AT) / FADE_MS, () => ctx.drawImage(f.left, 0, 0));
  return e < REMOVE_MS;
}
