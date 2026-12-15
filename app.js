const $ = id => document.getElementById(id);
const view = $('view'), ctx = view.getContext('2d');
let hayImg = null, needleImg = null, result = null, sprites = null, slots = null, showSorted = false, anim = 0;
const SORT_MS = 700, HOLD_MS = 300, TOTAL_MS = SORT_MS + HOLD_MS;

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

function wireDrop(dropId, inputId, thumbId, set) {
  const drop = $(dropId), input = $(inputId);
  const take = async file => { if (!file) return; const im = await readImage(file); $(thumbId).src = im.el.src; set(im); update(); };
  input.addEventListener('change', () => take(input.files[0]));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); });
}
wireDrop('dropHay', 'hayFile', 'hayThumb', im => { hayImg = im; result = null; kick(); });
wireDrop('dropNeedle', 'needleFile', 'needleThumb', im => { needleImg = im; result = null; });

const DEFAULT_HAYSTACK = 'images/haystack.png';
const DEFAULT_NEEDLE = 'images/needle.png';
Promise.all([readImage(DEFAULT_HAYSTACK), readImage(DEFAULT_NEEDLE)]).then(([hay, needle]) => {
  if (!hayImg) { hayImg = hay; $('hayThumb').src = hay.el.src; }
  if (!needleImg) { needleImg = needle; $('needleThumb').src = needle.el.src; }
  update(); kick();
});

function update() { $('btnRun').disabled = !hayImg; $('btnSorted').disabled = !result; }

$('btnRun').addEventListener('click', () => {
  const t = performance.now();
  result = analyse(hayImg.pixels, needleImg && needleImg.pixels);
  sprites = makeSprites(result);
  slots = sortedLayout(result);
  const ms = Math.round(performance.now() - t), top = result.ranked[0];
  $('status').textContent = `${result.pieces.length} pieces sorted by pink, ` +
    `best match at (${Math.round(top.cx)}, ${Math.round(top.cy)}) in ${ms} ms`;
  showSorted = false; sortedFrame = null;
  $('btnSorted').setAttribute('aria-pressed', 'false');
  update();
  anim = performance.now();
  kick();
});

$('btnSorted').addEventListener('click', () => {
  showSorted = !showSorted;
  $('btnSorted').setAttribute('aria-pressed', String(showSorted));
  anim = performance.now() - TOTAL_MS;
  kick();
});

function makeSprites(r) {
  const src = hayImg.pixels.data;
  const width = 1024;
  let x = 0, y = 0, rowH = 0;
  const at = new Map();
  for (const p of r.pieces) {
    const w = p.x1 - p.x0 + 1, h = p.y1 - p.y0 + 1;
    if (x + w > width) { x = 0; y += rowH + 1; rowH = 0; }
    at.set(p, { sx: x, sy: y, w, h });
    x += w + 1; rowH = Math.max(rowH, h);
  }
  const height = y + rowH + 1;
  const atlas = document.createElement('canvas'); atlas.width = width; atlas.height = height;
  const g = atlas.getContext('2d'), img = g.createImageData(width, height), d = img.data;
  for (const p of r.pieces) {
    const a = at.get(p);
    for (let yy = 0; yy < a.h; yy++) for (let xx = 0; xx < a.w; xx++) {
      const i = (p.y0 + yy) * r.width + p.x0 + xx;
      if (r.labels[i] !== p.label) continue;
      const o = ((a.sy + yy) * width + a.sx + xx) * 4;
      d[o] = src[i * 4]; d[o + 1] = src[i * 4 + 1]; d[o + 2] = src[i * 4 + 2]; d[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return { atlas, at };
}

function drawPiece(g, p, x, y, w = null, h = null) {
  const a = sprites.at.get(p);
  g.drawImage(sprites.atlas, a.sx, a.sy, a.w, a.h, x, y, w ?? a.w, h ?? a.h);
}

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function ring(x, y, r, colour, now) {
  ctx.strokeStyle = colour; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r + 6 + 4 * Math.sin(now / 200), 0, 7); ctx.stroke();
}

function moved(p, k) {
  const to = slots.get(p);
  return { x: p.cx + (to.x - p.cx) * k, y: p.cy + (to.y - p.cy) * k };
}

let frame = 0, sortedFrame = null;
function kick() { if (!frame) frame = requestAnimationFrame(tick); }
function tick(now) {
  frame = 0;
  if (draw(now)) kick();
}

function staggered(p, frac, w) {
  return ease(Math.max(0, Math.min(1, (frac - (p.cx / w) * 0.25) / 0.75)));
}

function draw(now) {
  if (!hayImg) return false;
  const { width: w, height: h } = hayImg.canvas;
  if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  if (!result) { ctx.drawImage(hayImg.canvas, 0, 0); return false; }
  if (!sortedFrame) {
    sortedFrame = document.createElement('canvas'); sortedFrame.width = w; sortedFrame.height = h;
    const g = sortedFrame.getContext('2d');
    for (const p of result.pieces) { const c = moved(p, 1); drawPiece(g, p, p.x0 + c.x - p.cx, p.y0 + c.y - p.cy); }
  }
  const e = now - anim;
  let frac;
  if (e < SORT_MS) frac = e / SORT_MS;
  else if (e < TOTAL_MS) frac = 1;
  else frac = showSorted ? 1 : 0;

  if (frac === 1) ctx.drawImage(sortedFrame, 0, 0);
  else if (frac === 0) ctx.drawImage(hayImg.canvas, 0, 0);
  else for (const p of result.pieces) {
    const c = moved(p, staggered(p, frac, w));
    drawPiece(ctx, p, p.x0 + c.x - p.cx, p.y0 + c.y - p.cy);
  }
  if (e >= SORT_MS) for (const p of result.matches) {
    const c = moved(p, staggered(p, frac, w));
    ring(c.x, c.y, p.radius, '#4ade80', now);
  }
  return e < TOTAL_MS || result.matches.size > 0;
}
