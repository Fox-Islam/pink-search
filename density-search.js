const GRID = 16;
const NEEDLE_ROTATIONS = 24;
const CELL = 4;
const TOLERANCE = 0.1;

function backgroundColour(img) {
  const { width: w, height: h, data } = img;
  const counts = new Int32Array(4096);
  for (let i = 0; i < w * h; i += 7) {
    if (data[i * 4 + 3] < 128) continue;
    counts[(data[i * 4] >> 4) << 8 | (data[i * 4 + 1] >> 4) << 4 | (data[i * 4 + 2] >> 4)]++;
  }
  let bgKey = 0;
  for (let k = 1; k < 4096; k++) if (counts[k] > counts[bgKey]) bgKey = k;
  return [((bgKey >> 8) & 15) * 16 + 8, ((bgKey >> 4) & 15) * 16 + 8, (bgKey & 15) * 16 + 8];
}

function isPink(data, j, bg) {
  if (data[j + 3] < 128) return false;
  const dr = data[j] - bg[0], dg = data[j + 1] - bg[1], db = data[j + 2] - bg[2];
  return dr * dr + dg * dg + db * db > 8100;
}

function foregroundMask(img) {
  const { width: w, height: h, data } = img;
  const bg = backgroundColour(img);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = isPink(data, i * 4, bg) ? 1 : 0;
  return { mask, bg };
}

function patchMask(img, bg, x0, y0, pw, ph) {
  const mask = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++)
    mask[y * pw + x] = isPink(img.data, ((y0 + y) * img.width + x0 + x) * 4, bg) ? 1 : 0;
  return mask;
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

function typicalRadius(img, bg, n = 40, size = 64) {
  const { width: w, height: h } = img, radii = [];
  const cols = Math.round(Math.sqrt(n * w / h)), rows = Math.ceil(n / cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x0 = Math.max(0, Math.min(w - size, Math.round((c + 0.5) * w / cols - size / 2)));
    const y0 = Math.max(0, Math.min(h - size, Math.round((r + 0.5) * h / rows - size / 2)));
    for (const p of labelPieces(patchMask(img, bg, x0, y0, size, size), size, size, 20).pieces)
      if (p.x0 > 0 && p.y0 > 0 && p.x1 < size - 1 && p.y1 < size - 1) radii.push(p.radius);
  }
  radii.sort((a, b) => a - b);
  return radii[radii.length >> 1];
}

function blockCounts(img, bg) {
  const { width: w, height: h, data } = img, cw = Math.ceil(w / CELL), ch = Math.ceil(h / CELL);
  const grid = new Int32Array(cw * ch);
  for (let y = 0, j = 0; y < h; y++) {
    const row = ((y / CELL) | 0) * cw;
    for (let x = 0; x < w; x++, j += 4) if (isPink(data, j, bg)) grid[row + ((x / CELL) | 0)]++;
  }
  return { grid, cw, ch };
}

function windowCounts({ grid, cw, ch }, win) {
  const sat = new Int32Array((cw + 1) * (ch + 1));
  for (let y = 0; y < ch; y++) {
    let run = 0;
    for (let x = 0; x < cw; x++) { run += grid[y * cw + x]; sat[(y + 1) * (cw + 1) + x + 1] = sat[y * (cw + 1) + x + 1] + run; }
  }
  const half = win >> 1, out = new Int32Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const x0 = Math.max(0, x - half), y0 = Math.max(0, y - half), x1 = Math.min(cw, x - half + win), y1 = Math.min(ch, y - half + win);
    out[y * cw + x] = sat[y1 * (cw + 1) + x1] - sat[y0 * (cw + 1) + x1] - sat[y1 * (cw + 1) + x0] + sat[y0 * (cw + 1) + x0];
  }
  return out;
}

function densityPeaks(counts, cw, ch, reach) {
  const peaks = [];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const v = counts[y * cw + x];
    if (v <= 0) continue;
    let top = true;
    for (let dy = -reach; dy <= reach && top; dy++) {
      const Y = y + dy;
      if (Y < 0 || Y >= ch) continue;
      for (let dx = -reach; dx <= reach; dx++) {
        const X = x + dx;
        if (X < 0 || X >= cw || (!dx && !dy)) continue;
        const u = counts[Y * cw + X];
        if (u > v || (u === v && (dy < 0 || (dy === 0 && dx < 0)))) { top = false; break; }
      }
    }
    if (top) peaks.push({ count: v, x: x * CELL + CELL / 2, y: y * CELL + CELL / 2 });
  }
  return peaks;
}

function tile(img, bg, peak, radius) {
  const { width: w, height: h, data } = img;
  let n = 0, sx = 0, sy = 0;
  const r = Math.ceil(radius);
  for (let y = Math.max(0, peak.y - r); y <= Math.min(h - 1, peak.y + r); y++)
    for (let x = Math.max(0, peak.x - r); x <= Math.min(w - 1, peak.x + r); x++)
      if ((x - peak.x) ** 2 + (y - peak.y) ** 2 <= radius * radius && isPink(data, (y * w + x) * 4, bg)) { n++; sx += x; sy += y; }
  const cx = n ? sx / n : peak.x, cy = n ? sy / n : peak.y;
  return { area: n, cx, cy, radius,
    x0: Math.max(0, Math.floor(cx - radius)), y0: Math.max(0, Math.floor(cy - radius)),
    x1: Math.min(w - 1, Math.ceil(cx + radius)), y1: Math.min(h - 1, Math.ceil(cy + radius)) };
}

function comparePatch(img, bg, spot, r0, needle) {
  const R = Math.ceil(r0 * 2.2);
  const x0 = Math.max(0, spot.x - R), y0 = Math.max(0, spot.y - R);
  const pw = Math.min(img.width, spot.x + R) - x0, ph = Math.min(img.height, spot.y + R) - y0;
  const { labels, pieces } = labelPieces(patchMask(img, bg, x0, y0, pw, ph), pw, ph, 20);
  let best = null, bd = Infinity;
  for (const p of pieces) {
    if (p.x0 === 0 || p.y0 === 0 || p.x1 === pw - 1 || p.y1 === ph - 1) continue;
    const d = Math.hypot(p.cx + x0 - spot.x, p.cy + y0 - spot.y);
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) return null;
  const base = descriptor(labels, pw, ph, best, 0);
  return { cx: best.cx + x0, cy: best.cy + y0, score: Math.min(...needle.rotations.map(n => ssd(base, n))) };
}

function analyse(hay, needleImg) {
  const { width: w, height: h } = hay;
  const bg = backgroundColour(hay);
  const r0 = typicalRadius(hay, bg);
  const blocks = blockCounts(hay, bg);
  const win = Math.max(1, Math.round((2 * r0) / CELL));
  const counts = windowCounts(blocks, win);
  const peaks = densityPeaks(counts, blocks.cw, blocks.ch, Math.max(1, (win >> 1) - 1));
  const pieces = peaks.map(peak => tile(hay, bg, peak, r0 + 3)).filter(p => p.area > 0);
  const byPink = [...pieces].sort((a, b) => a.area - b.area);

  let ranked = [];
  const spots = [];
  if (needleImg) {
    const needle = analyseNeedle(needleImg);
    const limit = pinkAtSize(needleImg, needle.radius, r0) * (1 + TOLERANCE);
    const seen = new Set();
    for (const peak of peaks) {
      if (peak.count > limit) continue;
      spots.push(peak);
      const found = comparePatch(hay, bg, peak, r0, needle);
      if (!found) continue;
      const key = `${Math.round(found.cx)},${Math.round(found.cy)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ranked.push(found);
    }
    ranked.sort((a, b) => a.score - b.score);
  }
  const matches = new Set();
  if (ranked.length) {
    const cut = ranked[0].score + Math.max(ranked[0].score * 0.25, 0.01);
    for (const found of ranked.filter(f => f.score <= cut).slice(0, 50)) {
      let nearest = null, nd = Infinity;
      for (const p of pieces) { const d = Math.hypot(p.cx - found.cx, p.cy - found.cy); if (d < nd) { nd = d; nearest = p; } }
      if (nearest) matches.add(nearest);
    }
  }
  return { bg, pieces, byPink, ranked, matches, spots, density: { blocks: blocks.grid, cw: blocks.cw, ch: blocks.ch, peaks }, width: w, height: h };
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
