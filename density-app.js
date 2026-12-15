const $ = id => document.getElementById(id);
const view = $('view'), ctx = view.getContext('2d');
let hayImg = null, needleImg = null, result = null, sprites = null, slots = null, showSorted = false, anim = 0;
const FADE_MS = 300, BLOCKS_MS = 600, SPOTS_MS = 700, FULL_MS = 700, MATCH_MS = 700;
const SPOTS_AT = BLOCKS_MS, FULL_AT = SPOTS_AT + SPOTS_MS, MATCH_AT = FULL_AT + FULL_MS, TOTAL_MS = MATCH_AT + MATCH_MS;
let densityFrames = null;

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
  densityFrames = makeDensityFrames(result);
  const ms = Math.round(performance.now() - t), top = result.ranked[0];
  $('status').textContent = `${result.pieces.length} pieces sorted by pink, ` +
    (top ? `best match at (${Math.round(top.cx)}, ${Math.round(top.cy)})` : 'no match') + ` in ${ms} ms`;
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
      const X = p.x0 + xx, Y = p.y0 + yy, i = Y * r.width + X;
      if ((X - p.cx) ** 2 + (Y - p.cy) ** 2 > p.radius * p.radius || !isPink(src, i * 4, r.bg)) continue;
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

function ring(x, y, r, colour, now) {
  ctx.strokeStyle = colour; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r + 6 + 4 * Math.sin(now / 200), 0, 7); ctx.stroke();
}

function ramp(v) {
  const p = [255, 20, 147];
  return v < 0.6 ? p.map(c => c * v / 0.6) : p.map(c => c + (255 - c) * (v - 0.6) / 0.4);
}

function makeDensityFrames(r) {
  const { blocks, cw, ch } = r.density;
  const small = document.createElement('canvas'); small.width = cw; small.height = ch;
  const g = small.getContext('2d'), img = g.createImageData(cw, ch);
  for (let i = 0; i < cw * ch; i++) img.data.set([...ramp(Math.min(1, blocks[i] / 16)), 255], i * 4);
  g.putImageData(img, 0, 0);

  const hole = r.pieces[0].radius + 4;
  const cover = spots => {
    const c = document.createElement('canvas'); c.width = r.width; c.height = r.height;
    const d = c.getContext('2d');
    d.fillStyle = '#000'; d.fillRect(0, 0, r.width, r.height);
    d.globalCompositeOperation = 'destination-out';
    for (const f of spots) { d.beginPath(); d.arc(f.cx, f.cy, hole, 0, 7); d.fill(); }
    return c;
  };
  return { small, cover: cover(r.ranked) };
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

function fade(a, draw) { ctx.globalAlpha = Math.max(0, Math.min(1, a)); draw(); ctx.globalAlpha = 1; }

function drawBlocks(w, h) {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(densityFrames.small, 0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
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

  if (e < SPOTS_AT) {
    ctx.drawImage(hayImg.canvas, 0, 0);
    fade(e / FADE_MS, () => drawBlocks(w, h));
    return true;
  }
  if (e < FULL_AT) {
    drawBlocks(w, h);
    fade((e - SPOTS_AT) / FADE_MS, () => ctx.drawImage(densityFrames.cover, 0, 0));
    return true;
  }
  if (e < MATCH_AT) {
    drawBlocks(w, h);
    fade((e - FULL_AT) / FADE_MS, () => ctx.drawImage(hayImg.canvas, 0, 0));
    ctx.drawImage(densityFrames.cover, 0, 0);
    return true;
  }
  if (e < TOTAL_MS) {
    ctx.drawImage(hayImg.canvas, 0, 0);
    ctx.drawImage(densityFrames.cover, 0, 0);
    for (const p of result.matches) ring(p.cx, p.cy, p.radius, '#4ade80', now);
    return true;
  }

  const frac = showSorted ? 1 : 0;
  ctx.drawImage(showSorted ? sortedFrame : hayImg.canvas, 0, 0);
  for (const p of result.matches) {
    const c = moved(p, frac);
    ring(c.x, c.y, p.radius, '#4ade80', now);
  }
  return result.matches.size > 0;
}
