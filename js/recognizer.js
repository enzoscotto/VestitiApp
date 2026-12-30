// Recognition on the phone: loads the model when it is needed and closes it when it is not, to free memory.
import { MODELS } from './models.js';
import { decodeLabels, classify } from './recognize.js';
import { garmentInput, pixels } from './image.js';
import { dominantColor } from './color.js';

let worker = null, loading = null, idle = null, labels = null;
export async function getLabels() {
  return labels ||= decodeLabels(await fetch('data/labels.json').then(r => { if (!r.ok) throw new Error('Etichette non trovate'); return r.json(); }));
}
function call(msg, transfer = [], onProgress) {
  const w = worker;
  return new Promise((resolve, reject) => {
    w.onerror = e => reject(new Error(e.message || 'Il riconoscimento non si è avviato'));
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') { if (data.total) onProgress?.(data.loaded / data.total, data.total); return; }
      data.type === 'done' ? resolve(data.result) : reject(new Error(data.message));
    };
    w.postMessage(msg, transfer);
  });
}
function close() { worker?.terminate(); worker = loading = null; }

function ensure(onProgress) {
  return loading ||= (async () => {
    worker = new Worker('js/worker.js', { type: 'module' });
    try { await call({ type: 'load', mode: 'capi', engine: 'cpu', dtype: 'q8' }, [], onProgress); }
    catch (e) { close(); throw e; }
  })();
}
export const modelSize = MODELS.capi.sizes.q8;

/** One photo at a time: the worker answers in order only to one call. */
let queue = Promise.resolve();
/**
 * @returns {Promise<{colors, shades, auto, error}>} auto is null when the model could not run: the garment is filled in by hand
 */
export function recognize(canvas, { detail = false, onProgress } = {}) {
  const job = queue.then(async () => {
    const p = pixels(canvas, detail ? 200 : 160), { colors, shades } = dominantColor(p.data, p.w, p.h, { detail });
    clearTimeout(idle);
    let auto = null, error = null;
    try {
      const l = await getLabels();
      await ensure(onProgress);
      const input = garmentInput(canvas);
      const { embedding } = await call({ type: 'run', ...input }, [input.data.buffer]);
      const c = classify(embedding, l);
      auto = { category: c.categoria, pattern: c.fantasia, style: c.stile };
    } catch (e) { error = e.message; close(); }
    idle = setTimeout(close, 60000);
    return { colors, shades, auto, error };
  });
  queue = job.catch(() => {});
  return job;
}
