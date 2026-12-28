// Main color of a garment, computed from pixels only (no AI). Pure functions, testable in Node.

export function rgbToOklab(r, g, b) {
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Italian color name for an OKLab color. */
export function colorName([L, a, b]) {
  const C = Math.hypot(a, b);
  const h = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  if (L < 0.24 && C < 0.05) return 'Nero';
  if (C < 0.022) return L < 0.36 ? 'Nero' : L < 0.88 ? 'Grigio' : 'Bianco';
  if (L > 0.93 && C < 0.035) return 'Bianco';
  if (h >= 215 && h < 288) {
    if (C < 0.03 && L > 0.4) return 'Grigio';
    return L < 0.4 ? 'Blu scuro' : L > 0.72 ? 'Azzurro' : 'Blu';
  }
  if (h >= 288 && h < 302 && C < 0.06 && L < 0.45) return 'Blu scuro';
  if (h >= 288 && h < 335) return L < 0.33 && C < 0.05 ? 'Nero' : 'Viola';
  if (h >= 335 || h < 42) {
    if (L < 0.3 && C < 0.035) return 'Nero';
    if (h > 25 && h < 42 && C < 0.1 && L < 0.62) return 'Marrone';
    if (L > 0.66) return C < 0.18 ? 'Rosa' : 'Rosso';
    if (h >= 335 || h < 12) return L < 0.42 ? 'Bordeaux' : 'Rosa';
    return L < 0.42 ? 'Bordeaux' : 'Rosso';
  }
  if (h < 112) {
    if (C < 0.03 && L < 0.6) return L < 0.33 ? 'Nero' : 'Grigio';
    if (C < 0.075 && L > 0.68) return 'Beige';
    if (h > 98 && L < 0.62) return 'Verde';
    if (L < 0.62) return h < 62 && C > 0.15 ? 'Arancione' : 'Marrone';
    if (h < 72) return C < 0.1 ? 'Beige' : 'Arancione';
    return C < 0.09 ? 'Beige' : 'Giallo';
  }
  if (h < 185) return L < 0.3 && C < 0.03 ? 'Nero' : 'Verde';
  return L > 0.75 ? 'Azzurro' : 'Verde';
}

/** Pixels that are probably the garment: the background is what is connected to the border and looks like it. */
function garmentMask(lab, w, h) {
  const n = w * h, ring = [], m = Math.max(1, Math.round(Math.min(w, h) * 0.03));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    if (x < m || y < m || x >= w - m || y >= h - m) ring.push(y * w + x);
  const groups = [];
  for (const i of ring) {
    let g = groups.find(g => dist(g.c, lab[i]) < 0.06);
    if (!g) groups.push(g = { c: lab[i].slice(), n: 0 });
    g.n++;
    for (let k = 0; k < 3; k++) g.c[k] += (lab[i][k] - g.c[k]) / g.n;
  }
  const bg = groups.filter(g => g.n > ring.length * 0.06).map(g => g.c);
  const isBg = i => bg.some(c => dist(c, lab[i]) < 0.075);
  const out = new Uint8Array(n), queue = [];
  const push = i => { if (!out[i] && isBg(i)) { out[i] = 1; queue.push(i); } };
  ring.forEach(push);
  while (queue.length) {
    const i = queue.pop(), x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  return out;
}

/**
 * @param {Uint8ClampedArray} rgba pixels of a small image (max side about 160)
 * @param {{piece?: boolean}} opt piece: the image is already cropped on the garment, so only its center is read
 * @returns {{main:string, others:string[], swatch:string, share:number}}
 */
export function dominantColor(rgba, w, h, { piece = false } = {}) {
  const lab = [];
  for (let i = 0; i < w * h; i++) lab.push(rgbToOklab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]));
  const inBox = (i, f) => Math.abs((i % w) / w - 0.5) < f / 2 && Math.abs(Math.floor(i / w) / h - 0.5) < f / 2;
  let idx = [];
  if (!piece) {
    const mask = garmentMask(lab, w, h);
    for (let i = 0; i < w * h; i++) if (!mask[i]) idx.push(i);
    // White on white, or a garment that fills the frame: the garment was taken for background.
    if (idx.length < w * h * 0.1) idx = [];
  }
  if (!idx.length) {
    idx = [];
    for (let i = 0; i < w * h; i++) if (inBox(i, piece ? 0.55 : 0.5)) idx.push(i);
  }
  const clusters = kmeans(idx.map(i => ({ p: lab[i], i, w: inBox(i, 0.5) ? 4 : 1 })), 5);
  const names = new Map();
  let total = 0;
  for (const c of clusters) {
    const name = colorName(c.c);
    const e = names.get(name) || { n: 0, top: null };
    e.n += c.n; total += c.n;
    if (!e.top || c.n > e.top.n) e.top = c;
    names.set(name, e);
  }
  const sorted = [...names].sort((a, b) => b[1].n - a[1].n);
  const [main, e] = sorted[0];
  // Swatch: the real average color, not a fixed one.
  const rgb = [0, 0, 0];
  for (const { i } of e.top.items) for (let k = 0; k < 3; k++) rgb[k] += rgba[i * 4 + k];
  const swatch = `rgb(${rgb.map(v => Math.round(v / e.top.items.length)).join(',')})`;
  return {
    main, swatch, share: e.n / total,
    others: sorted.slice(1).filter(([, x]) => x.n / total > 0.22).map(([name]) => name).slice(0, 2),
  };
}

function kmeans(points, k) {
  // Deterministic start: farthest points, so the same photo always gives the same color.
  const mean = [0, 1, 2].map(j => points.reduce((s, q) => s + q.p[j], 0) / points.length);
  const centers = [mean];
  while (centers.length < k) {
    let best = null, bd = 0.05;
    for (const q of points) {
      const d = Math.min(...centers.map(c => dist(c, q.p)));
      if (d > bd) { bd = d; best = q.p; }
    }
    if (!best) break;
    centers.push(best.slice());
  }
  let clusters;
  for (let it = 0; it < 8; it++) {
    clusters = centers.map(c => ({ c, n: 0, s: [0, 0, 0], items: [] }));
    for (const q of points) {
      let b = clusters[0], bd = Infinity;
      for (const c of clusters) { const d = dist(c.c, q.p); if (d < bd) { bd = d; b = c; } }
      b.n += q.w; b.items.push(q);
      for (let j = 0; j < 3; j++) b.s[j] += q.p[j] * q.w;
    }
    clusters = clusters.filter(c => c.n);
    clusters.forEach(c => { c.c = c.s.map(v => v / c.n); });
    centers.splice(0, centers.length, ...clusters.map(c => c.c));
  }
  return clusters;
}
