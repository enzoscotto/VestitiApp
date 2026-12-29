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

/** Standard shade of each color name, used when the photos do not show it. */
export const PALETTE = {
  Nero: '#1b1a1c', Grigio: '#8a8a8c', Bianco: '#f6f5f2', Beige: '#d8c4a4', Marrone: '#6b4730', Rosso: '#c22130', Bordeaux: '#64152a', Rosa: '#eeafc0',
  Arancione: '#e87c22', Giallo: '#efcf39', Verde: '#3f7d4b', Azzurro: '#98c3ea', Blu: '#2a55a8', 'Blu scuro': '#1b2446', Viola: '#6f3f98',
};
export const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const rgbToHex = rgb => '#' + rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
export const nameOfHex = hex => colorName(rgbToOklab(...hexToRgb(hex)));

/**
 * @param {Uint8ClampedArray} rgba pixels of a small image (max side about 160)
 * @param {{piece?: boolean, detail?: boolean}} opt piece: cropped on the garment, only its center is read;
 *   detail: a close-up, everything in the frame is garment
 * @returns {{main:string, others:string[], swatch:string, colors:object[], shades:object[]}}
 *   colors: the names found, each with a shade; shades: every group of similar pixels. x and y are between 0 and 1.
 */
export function dominantColor(rgba, w, h, { piece = false, detail = false } = {}) {
  const lab = [];
  for (let i = 0; i < w * h; i++) lab.push(rgbToOklab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]));
  const inBox = (i, f) => Math.abs((i % w) / w - 0.5) < f / 2 && Math.abs(Math.floor(i / w) / h - 0.5) < f / 2;
  let idx = [];
  if (!piece && !detail) {
    const mask = garmentMask(lab, w, h);
    for (let i = 0; i < w * h; i++) if (!mask[i]) idx.push(i);
    // White on white, or a garment that fills the frame: the garment was taken for background.
    if (idx.length < w * h * 0.1) idx = [];
  }
  if (!idx.length) {
    for (let i = 0; i < w * h; i++) if (inBox(i, detail ? 0.9 : piece ? 0.55 : 0.5)) idx.push(i);
  }
  const clusters = kmeans(idx.map(i => ({ p: lab[i], i, w: detail || !inBox(i, 0.5) ? 1 : 4 })), detail ? 6 : 5);
  const total = clusters.reduce((s, c) => s + c.n, 0);
  const placed = [];
  const shades = clusters.sort((a, b) => b.n - a.n).map(c => {
    const rgb = [0, 0, 0];
    for (const { i } of c.items) for (let k = 0; k < 3; k++) rgb[k] += rgba[i * 4 + k] / c.items.length;
    // Marker: a pixel close to the average shade, near the center but not on top of another marker.
    let at = c.items[0].i, best = Infinity;
    for (const { i, p } of c.items) {
      const x = (i % w + 0.5) / w - 0.5, y = (Math.floor(i / w) + 0.5) / h - 0.5;
      const d = dist(p, c.c) + 0.04 * Math.hypot(x, y) + placed.reduce((s, q) => s + Math.max(0, 0.2 - Math.hypot(x - q[0], y - q[1])), 0);
      if (d < best) { best = d; at = i; }
    }
    placed.push([(at % w + 0.5) / w - 0.5, (Math.floor(at / w) + 0.5) / h - 0.5]);
    return {
      name: colorName(c.c), hex: rgbToHex(rgb), share: +(c.n / total).toFixed(3),
      x: +((at % w + 0.5) / w).toFixed(3), y: +((Math.floor(at / w) + 0.5) / h).toFixed(3),
    };
  });
  const colors = groupShades(shades).filter((c, i) => !i || c.share > (detail ? 0.15 : 0.22)).slice(0, 3);
  return { main: colors[0].name, swatch: colors[0].hex, others: colors.slice(1).map(c => c.name), colors, shades };
}

/** One color for each name, with its most common shade. */
export function groupShades(shades) {
  const names = new Map();
  for (const s of [...shades].sort((a, b) => b.share - a.share)) {
    const e = names.get(s.name);
    if (e) e.share += s.share; else names.set(s.name, { ...s });
  }
  return [...names.values()].sort((a, b) => b.share - a.share);
}

const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const unlin = v => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
/** Removes the light of the room, as measured by matchColors. */
export const relight = (rgb, gain) => gain ? rgb.map((v, k) => unlin(Math.min(1, lin(v) * gain[k]))) : rgb;
const hue = ([, a, b]) => Math.atan2(b, a) * 180 / Math.PI;
const NEUTRAL = new Set(['Nero', 'Grigio', 'Bianco']);

/**
 * Finds in the photos the shades of the colors the user named.
 * If white is one of them, the lightest neutral shade must be that white: the difference is the light of the room,
 * and it is removed from the other colors too.
 * @param {{name:string, tone:string|null}[]} wanted
 * @param {object[]} shades from dominantColor, in any number of photos
 * @returns {object[]} same order as wanted; source: 'foto' or 'standard'
 */
export function matchColors(wanted, shades) {
  const all = shades.map(s => ({ ...s, rgb: hexToRgb(s.hex) }));
  let white = null, gain = null;
  if (wanted.some(w => w.name === 'Bianco')) {
    white = all.map(s => ({ s, lab: rgbToOklab(...s.rgb) })).filter(({ lab }) => Math.hypot(lab[1], lab[2]) < 0.05 && lab[0] > 0.45)
      .sort((a, b) => b.lab[0] - a.lab[0])[0]?.s ?? null;
    if (white) {
      gain = white.rgb.map(v => Math.max(1, lin(244) / Math.max(0.01, lin(v))));
      for (const s of all) s.rgb = relight(s.rgb, gain);
    }
  }
  const used = new Set();
  return wanted.map(({ name, tone }) => {
    const target = rgbToOklab(...hexToRgb(PALETTE[name]));
    let best = null, score = Infinity;
    for (const s of all) {
      if (used.has(s) || (s === white && name !== 'Bianco')) continue;
      const lab = rgbToOklab(...s.rgb), same = colorName(lab) === name;
      const dh = Math.abs(((hue(lab) - hue(target) + 540) % 360) - 180);
      const near = !NEUTRAL.has(name) && dh < 32 && Math.hypot(lab[1], lab[2]) > 0.025;
      if (!same && !near && !(s === white && name === 'Bianco')) continue;
      const d = (s === white && name === 'Bianco' ? -1 : 0) + (same ? 0 : 0.3) + dist(lab, target) - s.share * 0.2;
      if (d < score) { score = d; best = s; }
    }
    if (!best) {
      const k = tone === 'chiaro' ? 0.45 : tone === 'scuro' ? -0.4 : 0;
      return { name, hex: rgbToHex(hexToRgb(PALETTE[name]).map(v => k > 0 ? v + (255 - v) * k : v * (1 + k))), source: 'standard' };
    }
    used.add(best);
    return { name, hex: rgbToHex(best.rgb), x: best.x, y: best.y, photo: best.photo, source: 'foto', ...(gain && { gain }) };
  });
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
