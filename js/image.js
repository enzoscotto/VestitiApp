// Photo reading and preparation. Runs in the page, so the worker receives only the numbers it needs.
import { SIGLIP_SIZE } from './recognize.js';

const MAX_SIDE = 1024; // same size planned for the app: the original photo is released at once

const make = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

/** Frees the memory of a canvas now: Safari may keep it for a long time otherwise. */
export function release(c) { c.width = c.height = 0; }

/** High quality reduction: halves until close to the size, then the last step. Regions are in source pixels. */
export function resize(src, w, h, region = [0, 0, src.naturalWidth || src.width, src.naturalHeight || src.height]) {
  let [x, y, sw, sh] = region, cur = src, prev = null;
  while (sw / 2 >= w && sh / 2 >= h) {
    const nw = Math.round(sw / 2), nh = Math.round(sh / 2), c = make(nw, nh);
    draw(c, cur, x, y, sw, sh);
    if (prev) release(prev);
    prev = cur = c; x = y = 0; sw = nw; sh = nh;
  }
  const out = make(w, h);
  draw(out, cur, x, y, sw, sh);
  if (prev) release(prev);
  return out;
}

function draw(c, src, x, y, sw, sh) {
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, x, y, sw, sh, 0, 0, c.width, c.height);
}

/** Reads a photo chosen from the library and returns it reduced to MAX_SIDE. */
export async function loadPhoto(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await img.decode().catch(() => { throw new Error('Foto non leggibile'); });
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const canvas = make(w, h);
    draw(canvas, img, 0, 0, img.naturalWidth, img.naturalHeight);
    return { canvas, original: `${img.naturalWidth}×${img.naturalHeight}` };
  } finally {
    img.src = '';
    URL.revokeObjectURL(url);
  }
}

export function pixels(canvas, maxSide, box = [0, 0, 1, 1]) {
  const region = [box[0] * canvas.width, box[1] * canvas.height, (box[2] - box[0]) * canvas.width, (box[3] - box[1]) * canvas.height].map(Math.floor);
  region[2] = Math.max(1, region[2]); region[3] = Math.max(1, region[3]);
  const k = Math.min(1, maxSide / Math.max(region[2], region[3]));
  const w = Math.max(1, Math.round(region[2] * k)), h = Math.max(1, Math.round(region[3] * k));
  const c = resize(canvas, w, h, region);
  const { data } = c.getContext('2d').getImageData(0, 0, w, h);
  release(c);
  return { data, w, h };
}

function toTensor(canvas, mean, std) {
  const { width: w, height: h } = canvas, n = w * h;
  const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (data[i * 4 + c] / 255 - mean[c]) / std[c];
  release(canvas);
  return { data: out, dims: [1, 3, h, w] };
}

export const garmentInput = canvas => toTensor(resize(canvas, SIGLIP_SIZE, SIGLIP_SIZE), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);

/** YOLOS: short side 512, long side up to 864, multiples of 16 (the model works on 16 pixel tiles). */
export function outfitInput(canvas) {
  const k = Math.min(512 / Math.min(canvas.width, canvas.height), 864 / Math.max(canvas.width, canvas.height));
  const r = v => Math.max(16, Math.round(v * k / 16) * 16);
  return toTensor(resize(canvas, r(canvas.width), r(canvas.height)), [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
}

/** Copy of the photo to keep on the phone, to pick colors from it later. */
export async function photoBlob(canvas, side = 800) {
  const k = Math.min(1, side / Math.max(canvas.width, canvas.height));
  const c = resize(canvas, Math.round(canvas.width * k), Math.round(canvas.height * k));
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
  release(c);
  return blob;
}

export function thumbnail(canvas, side = 240) {
  const k = Math.min(1, side / Math.max(canvas.width, canvas.height));
  const c = resize(canvas, Math.round(canvas.width * k), Math.round(canvas.height * k));
  const url = c.toDataURL('image/jpeg', 0.7);
  release(c);
  return url;
}
