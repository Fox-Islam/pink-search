const GRID = 16;
const PAIR_ROTATIONS = 12;
const NEEDLE_ROTATIONS = 24;
const CANDIDATES = 12;

function foregroundMask(img) {
  const { width: w, height: h, data } = img;
  const counts = new Int32Array(4096);
  for (let i = 0; i < w * h; i += 7) {
    if (data[i * 4 + 3] < 128) continue;
    counts[(data[i * 4] >> 4) << 8 | (data[i * 4 + 1] >> 4) << 4 | (data[i * 4 + 2] >> 4)]++;
  }
  let bgKey = 0;
  for (let k = 1; k < 4096; k++) if (counts[k] > counts[bgKey]) bgKey = k;
  const bg = [((bgKey >> 8) & 15) * 16 + 8, ((bgKey >> 4) & 15) * 16 + 8, (bgKey & 15) * 16 + 8];
  const mask = new Uint8Array(w * h);
  const [br, bgr, bb] = bg;
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    if (data[j + 3] < 128) continue;
    const dr = data[j] - br, dg = data[j + 1] - bgr, db = data[j + 2] - bb;
    mask[i] = dr * dr + dg * dg + db * db > 8100 ? 1 : 0;
  }
  return { mask, bg };
}

function labelPieces(mask, w, h, minArea) {
  const rowGrown = new Uint8Array(w * h), grown = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++)
    rowGrown[i] = mask[i] | (x > 0 ? mask[i - 1] : 0) | (x < w - 1 ? mask[i + 1] : 0);
  for (let i = 0; i < w * h; i++)
    grown[i] = rowGrown[i] | (i >= w ? rowGrown[i - w] : 0) | (i < w * (h - 1) ? rowGrown[i + w] : 0);

  let cap = 1 << 14, runY = new Int32Array(cap), runS = new Int32Array(cap), runE = new Int32Array(cap), parent = new Int32Array(cap);
  let n = 0;
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  let prevStart = 0, prevEnd = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w, rowStart = n;
    let j = prevStart;
    for (let x = 0; x < w; x++) {
      if (!grown[row + x]) continue;
      const s = x;
      while (x < w && grown[row + x]) x++;
      const e = x - 1;
      if (n === cap) {
        cap *= 2;
        const grow = a => { const b = new Int32Array(cap); b.set(a); return b; };
        runY = grow(runY); runS = grow(runS); runE = grow(runE); parent = grow(parent);
      }
      runY[n] = y; runS[n] = s; runE[n] = e; parent[n] = n;
      while (j < prevEnd && runE[j] < s - 1) j++;
      for (let k = j; k < prevEnd && runS[k] <= e + 1; k++) {
        const a = find(n), b = find(k);
        if (a !== b) { if (a < b) parent[b] = a; else parent[a] = b; }
      }
      n++;
    }
    prevStart = rowStart; prevEnd = n;
  }

  const labels = new Int32Array(w * h);
  const id = new Int32Array(n).fill(0);
  const stats = [];
  for (let r = 0; r < n; r++) {
    const root = find(r);
    if (!id[root]) { id[root] = stats.length + 1; stats.push({ label: id[root], area: 0, sx: 0, sy: 0, x0: w, y0: h, x1: 0, y1: 0 }); }
    const st = stats[id[root] - 1], y = runY[r], row = y * w;
    for (let x = runS[r]; x <= runE[r]; x++) {
      if (!mask[row + x]) continue;
      labels[row + x] = st.label;
      st.area++; st.sx += x; st.sy += y;
      if (x < st.x0) st.x0 = x; if (x > st.x1) st.x1 = x; if (y < st.y0) st.y0 = y; if (y > st.y1) st.y1 = y;
    }
  }
  const pieces = [];
  for (const st of stats) {
    if (st.area < minArea) continue;
    pieces.push({ label: st.label, area: st.area, cx: st.sx / st.area, cy: st.sy / st.area, x0: st.x0, y0: st.y0, x1: st.x1, y1: st.y1 });
  }
  for (const p of pieces) {
    let r2 = 0;
    for (let y = p.y0; y <= p.y1; y++) for (let x = p.x0; x <= p.x1; x++)
      if (labels[y * w + x] === p.label) r2 = Math.max(r2, (x - p.cx) ** 2 + (y - p.cy) ** 2);
    p.radius = Math.sqrt(r2) + 0.5;
  }
  return { labels, pieces };
}

function descriptor(labels, w, h, p, angle) {
  const out = new Float32Array(GRID * GRID);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const cell = (2 * p.radius) / GRID;
  const k = Math.max(2, Math.min(8, Math.ceil(cell * 2)));
  for (let gy = 0; gy < GRID; gy++) for (let gx = 0; gx < GRID; gx++) {
    let hit = 0;
    for (let sy = 0; sy < k; sy++) for (let sx = 0; sx < k; sx++) {
      const u = (gx + (sx + 0.5) / k) * cell - p.radius;
      const v = (gy + (sy + 0.5) / k) * cell - p.radius;
      const x = Math.round(p.cx + u * cos - v * sin), y = Math.round(p.cy + u * sin + v * cos);
      if (x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === p.label) hit++;
    }
    out[gy * GRID + gx] = hit / (k * k);
  }
  return out;
}

function ssd(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return s / a.length; }

function rotations(labels, w, h, p, n) {
  return Array.from({ length: n }, (_, i) => descriptor(labels, w, h, p, (2 * Math.PI * i) / n));
}

function inkRatio(labels, w, h, p) {
  let edge = 0;
  const x0 = p.x0 ?? 0, y0 = p.y0 ?? 0, x1 = p.x1 ?? w - 1, y1 = p.y1 ?? h - 1;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (labels[y * w + x] !== p.label) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
        labels[y * w + x - 1] !== p.label || labels[y * w + x + 1] !== p.label ||
        labels[(y - 1) * w + x] !== p.label || labels[(y + 1) * w + x] !== p.label) edge++;
  }
  return p.area / edge / p.radius;
}

function shrink(img, size) {
  const k = Math.max(1, Math.ceil(Math.max(img.width, img.height) / size));
  if (k === 1) return img;
  const w = Math.floor(img.width / k), h = Math.floor(img.height / k), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sum = [0, 0, 0, 0];
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const i = ((y * k + dy) * img.width + x * k + dx) * 4;
      for (let c = 0; c < 4; c++) sum[c] += img.data[i + c];
    }
    for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = sum[c] / (k * k);
  }
  return { width: w, height: h, data };
}

function resize(img, scale) {
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx0 = Math.floor(x / scale), sx1 = Math.min(img.width, Math.max(sx0 + 1, Math.floor((x + 1) / scale)));
    const sy0 = Math.floor(y / scale), sy1 = Math.min(img.height, Math.max(sy0 + 1, Math.floor((y + 1) / scale)));
    const sum = [0, 0, 0, 0];
    for (let yy = sy0; yy < sy1; yy++) for (let xx = sx0; xx < sx1; xx++) {
      const i = (yy * img.width + xx) * 4;
      for (let c = 0; c < 4; c++) sum[c] += img.data[i + c];
    }
    const n = (sx1 - sx0) * (sy1 - sy0);
    for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = sum[c] / n;
  }
  return { width: w, height: h, data };
}

function analyseNeedle(full) {
  const img = shrink(full, 96);
  const { width: w, height: h } = img;
  const { mask } = foregroundMask(img);
  const labels = new Int32Array(w * h);
  let area = 0, sx = 0, sy = 0;
  for (let i = 0; i < w * h; i++) if (mask[i]) { labels[i] = 1; area++; sx += i % w; sy += Math.floor(i / w); }
  if (!area) throw new Error('The needle has no foreground');
  const p = { label: 1, area, cx: sx / area, cy: sy / area };
  let r2 = 0;
  for (let i = 0; i < w * h; i++) if (mask[i]) r2 = Math.max(r2, (i % w - p.cx) ** 2 + (Math.floor(i / w) - p.cy) ** 2);
  p.radius = Math.sqrt(r2) + 0.5;
  return { rotations: rotations(labels, w, h, p, NEEDLE_ROTATIONS), radius: p.radius * full.width / w };
}

function pinkAtSize(full, needleRadius, radius) {
  const { mask } = foregroundMask(resize(full, radius / needleRadius));
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}

function analyse(hay, needleImg) {
  const { width: w, height: h } = hay;
  const { mask } = foregroundMask(hay);
  const { labels, pieces } = labelPieces(mask, w, h, 20);
  const sizes = pieces.map(p => p.area).sort((a, b) => a - b);
  const typical = sizes[Math.floor(sizes.length / 2)];
  const kept = pieces.filter(p => p.area >= typical * 0.08);
  const byPink = [...kept].sort((a, b) => a.area - b.area);

  let ranked, candidates;
  if (needleImg) {
    const needle = analyseNeedle(needleImg);
    const radii = kept.map(p => p.radius).sort((a, b) => a - b);
    const pink = pinkAtSize(needleImg, needle.radius, radii[radii.length >> 1]);
    const window = Math.max(20, Math.ceil(kept.length * 0.1));
    let lo = 0, hi = byPink.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (byPink[mid].area < pink) lo = mid + 1; else hi = mid; }
    let a = lo - 1, b = lo;
    candidates = [];
    while (candidates.length < window && (a >= 0 || b < byPink.length)) {
      if (b >= byPink.length || (a >= 0 && pink - byPink[a].area <= byPink[b].area - pink)) candidates.push(byPink[a--]);
      else candidates.push(byPink[b++]);
    }
    for (const p of candidates) {
      p.base = descriptor(labels, w, h, p, 0);
      p.score = Math.min(...needle.rotations.map(n => ssd(p.base, n)));
    }
    ranked = candidates.sort((a, b) => a.score - b.score);
  } else {
    candidates = kept;
    for (const p of kept) { p.ratio = inkRatio(labels, w, h, p); p.base = descriptor(labels, w, h, p, 0); }
    const byRatio = [...kept].sort((a, b) => a.ratio - b.ratio);
    byRatio.forEach((p, i) => { p.order = i; });
    const rots = new Map(kept.map(p => [p, rotations(labels, w, h, p, PAIR_ROTATIONS)]));
    for (const p of kept) {
      let best = Infinity;
      for (let j = Math.max(0, p.order - CANDIDATES); j <= Math.min(kept.length - 1, p.order + CANDIDATES); j++) {
        if (j === p.order) continue;
        for (const r of rots.get(byRatio[j])) best = Math.min(best, ssd(p.base, r));
      }
      p.score = -best;
    }
    ranked = [...kept].sort((a, b) => a.score - b.score);
  }
  const best = ranked[0].score;
  const gap = needleImg ? Math.max(Math.abs(best) * 0.25, 0.01) : 0;
  const matches = new Set(ranked.filter(p => p.score <= best + gap).slice(0, 50));
  return { labels, pieces: kept, byPink, ranked, matches, width: w, height: h };
}

function sortedLayout(result) {
  const { pieces, width: w, height: h } = result;
  const sizes = pieces.map(p => Math.max(p.x1 - p.x0, p.y1 - p.y0) + 1).sort((a, b) => a - b);
  let cell = Math.ceil(sizes[Math.floor(sizes.length * 0.9)] * 1.15);
  while (cell > 4 && Math.ceil(pieces.length / Math.floor(w / cell)) * cell > h) cell--;
  const cols = Math.floor(w / cell), rows = Math.ceil(pieces.length / cols);
  const top = (h - rows * cell) / 2, left = (w - cols * cell) / 2;
  const slots = new Map();
  result.byPink.forEach((p, i) => {
    slots.set(p, { x: left + (i % cols) * cell + cell / 2, y: top + Math.floor(i / cols) * cell + cell / 2 });
  });
  return slots;
}
