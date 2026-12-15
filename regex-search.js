const DEFAULT_REMOVE = '1{5,}';
const DEFAULT_SEARCH = '1+(?:0{1,4}1+){4,}';
const CROSS_REACH = 30;

function compile(source) {
  const m = source.trim().match(/^\/(.*)\/([a-z]*)$/s);
  const body = m ? m[1] : source.trim(), flags = m ? m[2] : '';
  return new RegExp(body, [...new Set(flags + 'g')].join(''));
}

function backgroundColour({ width: w, height: h, data }) {
  const counts = new Int32Array(4096);
  for (let i = 0; i < w * h; i += 7) {
    if (data[i * 4 + 3] < 128) continue;
    counts[(data[i * 4] >> 4) << 8 | (data[i * 4 + 1] >> 4) << 4 | (data[i * 4 + 2] >> 4)]++;
  }
  let k = 0;
  for (let i = 1; i < 4096; i++) if (counts[i] > counts[k]) k = i;
  return [((k >> 8) & 15) * 16 + 8, ((k >> 4) & 15) * 16 + 8, (k & 15) * 16 + 8];
}

function pinkMask(img) {
  const { width: w, height: h, data } = img, bg = backgroundColour(img), mask = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    if (data[j + 3] < 128) continue;
    const dr = data[j] - bg[0], dg = data[j + 1] - bg[1], db = data[j + 2] - bg[2];
    mask[i] = dr * dr + dg * dg + db * db > 8100 ? 1 : 0;
  }
  return mask;
}

function rowStrings(g, w, h) {
  const out = [];
  for (let y = 0; y < h; y++) { const p = new Array(w); for (let x = 0; x < w; x++) p[x] = g[y * w + x]; out.push(p.join('')); }
  return out;
}

function colStrings(g, w, h) {
  const out = [];
  for (let x = 0; x < w; x++) { const p = new Array(h); for (let y = 0; y < h; y++) p[y] = g[y * w + x]; out.push(p.join('')); }
  return out;
}

function removeOverlap(img, source) {
  const re = compile(source);
  const { width: w, height: h } = img, T = [performance.now()];
  const mask = pinkMask(img);

  const across = new Uint8Array(w * h), down = new Uint8Array(w * h);
  rowStrings(mask, w, h).forEach((s, y) => { for (const m of s.matchAll(re)) across.fill(1, y * w + m.index, y * w + m.index + m[0].length); });
  colStrings(mask, w, h).forEach((s, x) => { for (const m of s.matchAll(re)) for (let i = 0; i < m[0].length; i++) down[(m.index + i) * w + x] = 1; });
  const cores = new Uint8Array(w * h), left = Uint8Array.from(mask);
  for (let i = 0; i < w * h; i++) if (across[i] && down[i] && mask[i]) { cores[i] = 1; left[i] = 0; }
  T.push(performance.now());

  const pink = mask.reduce((a, v) => a + v, 0), remaining = left.reduce((a, v) => a + v, 0);
  return { mask, across, down, cores, left, pink, remaining, width: w, height: h, T };
}

function searchBothWays(bits, w, h, source) {
  const re = compile(source), T = [performance.now()];
  const rows = rowStrings(bits, w, h), cols = colStrings(bits, w, h);
  const across = new Uint8Array(w * h), down = new Uint8Array(w * h), rowHits = [], colHits = [];
  rows.forEach((s, y) => { for (const m of s.matchAll(re)) if (m[0].length) { across.fill(1, y * w + m.index, y * w + m.index + m[0].length); rowHits.push({ y, x0: m.index, x1: m.index + m[0].length - 1 }); } });
  cols.forEach((s, x) => { for (const m of s.matchAll(re)) if (m[0].length) { for (let i = 0; i < m[0].length; i++) down[(m.index + i) * w + x] = 1; colHits.push({ x, y0: m.index, y1: m.index + m[0].length - 1 }); } });
  const spots = [];
  for (let i = 0; i < w * h; i++) {
    if (!across[i] || !down[i]) continue;
    const x = i % w, y = (i / w) | 0;
    let p = spots.find(q => Math.hypot(q.x - x, q.y - y) < CROSS_REACH);
    if (!p) { p = { x, y, n: 0, sx: 0, sy: 0 }; spots.push(p); }
    p.n++; p.sx += x; p.sy += y; p.x = p.sx / p.n; p.y = p.sy / p.n;
  }
  spots.sort((a, b) => b.n - a.n);
  T.push(performance.now());
  return { re, rows, cols, across, down, rowHits, colHits, spots, cross: spots[0] || null, T };
}
