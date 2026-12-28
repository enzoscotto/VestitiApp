// From raw model output to readable results. Pure functions, testable in Node.

export const SIGLIP_SIZE = 224;

/** Decodes data/labels.json: every label has its text embedding, computed once on the PC (tools/build_labels.py). */
export function decodeLabels(json) {
  const bytes = Uint8Array.from(atob(json.vectors), c => c.charCodeAt(0));
  const all = new Float32Array(bytes.buffer);
  let k = 0;
  const groups = {};
  for (const [group, names] of Object.entries(json.groups))
    groups[group] = names.map(name => ({ name, vec: all.subarray(k, k += json.dim) }));
  return { groups, scale: json.scale };
}

/** Compares an image embedding with the labels of each group. */
export function classify(embedding, { groups, scale }) {
  const norm = Math.hypot(...embedding);
  const out = {};
  for (const [group, labels] of Object.entries(groups)) {
    const scores = labels.map(l => {
      let s = 0;
      for (let i = 0; i < l.vec.length; i++) s += l.vec[i] * embedding[i];
      return s / norm * scale;
    });
    const max = Math.max(...scores);
    const exp = scores.map(s => Math.exp(s - max));
    const sum = exp.reduce((a, b) => a + b, 0);
    out[group] = labels.map((l, i) => ({ name: l.name, p: exp[i] / sum })).sort((a, b) => b.p - a.p).slice(0, 3);
  }
  return out;
}

// Fashionpedia classes that matter. Accessories and details (pockets, collars, sleeves) are ignored.
const PIECES = {
  0: ['Camicia', 'inner'], 1: ['Maglietta o felpa', 'inner'], 2: ['Maglione', 'inner'],
  3: ['Cardigan', 'outer'], 4: ['Giacca', 'outer'], 5: ['Gilet', 'outer'], 9: ['Cappotto', 'outer'], 12: ['Mantella', 'outer'],
  6: ['Pantaloni', 'bottom'], 7: ['Pantaloncini', 'bottom'], 8: ['Gonna', 'bottom'],
  10: ['Vestito', 'whole'], 11: ['Tuta intera', 'whole'], 23: ['Scarpe', 'shoes'],
};
export const SURE = 0.6, MAYBE = 0.3;

function iou(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const area = r => (r[2] - r[0]) * (r[3] - r[1]);
  return w * h / (area(a) + area(b) - w * h);
}

/** How much of a is inside b. */
function inside(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return w <= 0 || h <= 0 ? 0 : w * h / Math.max(1e-6, (a[2] - a[0]) * (a[3] - a[1]));
}

/**
 * YOLOS output -> main garments. Boxes are [x0,y0,x1,y1] between 0 and 1.
 * Duplicates are removed only inside the same layer, so a jacket over a shirt stays two pieces.
 */
export function detectPieces(logits, boxes, queries, classes) {
  const found = [];
  for (let q = 0; q < queries; q++) {
    const row = logits.subarray(q * classes, (q + 1) * classes);
    const max = Math.max(...row);
    let sum = 0;
    for (const v of row) sum += Math.exp(v - max);
    let best = -1, score = 0;
    for (const id of Object.keys(PIECES)) {
      const p = Math.exp(row[id] - max) / sum;
      if (p > score) { score = p; best = id; }
    }
    if (score < MAYBE) continue;
    const [cx, cy, w, h] = boxes.subarray(q * 4, q * 4 + 4);
    const c = v => Math.min(1, Math.max(0, v));
    const [name, layer] = PIECES[best];
    found.push({ name, layer, score, box: [c(cx - w / 2), c(cy - h / 2), c(cx + w / 2), c(cy + h / 2)] });
  }
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of found) {
    if (f.layer === 'shoes') {
      const s = kept.find(k => k.layer === 'shoes');
      if (s) { (s.extra ||= []).push(f.box); continue; }
    } else if (kept.some(k => k.layer === f.layer && (iou(k.box, f.box) > 0.5 || (k.name === f.name && inside(f.box, k.box) > 0.6)))) continue;
    kept.push(f);
  }
  // A dress is also seen as "top + skirt", and the other way round: the most certain reading wins.
  for (const dress of kept.filter(k => k.layer === 'whole')) {
    const parts = kept.filter(k => (k.layer === 'inner' || k.layer === 'bottom') && inside(k.box, dress.box) > 0.6);
    const drop = parts.some(p => p.score > dress.score) ? [dress] : parts;
    for (const d of drop) kept.splice(kept.indexOf(d), 1);
  }
  const order = ['outer', 'inner', 'whole', 'bottom', 'shoes'];
  return kept.map(k => ({ ...k, sure: k.score >= SURE }))
    .sort((a, b) => order.indexOf(a.layer) - order.indexOf(b.layer));
}
