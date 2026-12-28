// Runs one model. The page ends this worker to change model: it is the only sure way to give all the memory back.
import { env, SiglipVisionModel, AutoModelForObjectDetection, Tensor } from './vendor/transformers.min.js';
import { MODELS, CACHE } from './models.js';

env.cacheKey = CACHE;
env.allowLocalModels = false;

/**
 * ONNX Runtime build. The default one ("asyncify") makes Safari 26 use more and more memory until the page reloads,
 * even when the work is over (webkit.org/b/304810, onnxruntime#26827). So:
 * - CPU: plain build, no asyncify, no GPU;
 * - GPU: "jspi" build where the browser supports it, asyncify only as a last resort.
 */
function pickBuild(engine) {
  const build = engine === 'cpu' ? 'semplice' : 'Suspending' in WebAssembly ? 'jspi' : 'asyncify';
  const suffix = build === 'semplice' ? '' : `.${build}`;
  const { wasm, versions } = env.backends.onnx;
  const base = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${versions.web}/dist/ort-wasm-simd-threaded${suffix}`;
  wasm.wasmPaths = { mjs: `${base}.mjs`, wasm: `${base}.wasm` };
  wasm.numThreads = 1; // GitHub Pages does not allow more
  return build;
}

let model, mode;

async function load(msg) {
  mode = msg.mode;
  const { repo, revision } = MODELS[mode];
  if (msg.engine === 'gpu' && !(await navigator.gpu?.requestAdapter())) throw new Error('Questo browser non permette di usare la GPU (WebGPU)');
  const build = pickBuild(msg.engine);
  const cls = mode === 'capi' ? SiglipVisionModel : AutoModelForObjectDetection;
  model = await cls.from_pretrained(repo, {
    revision, dtype: msg.dtype, device: msg.engine === 'gpu' ? 'webgpu' : 'wasm',
    progress_callback: p => {
      if (p.status === 'progress' && p.file.endsWith('.onnx')) postMessage({ type: 'progress', loaded: p.loaded, total: p.total });
    },
  });
  return { build };
}

async function run({ data, dims }) {
  const input = new Tensor('float32', data, dims);
  const out = await model({ pixel_values: input });
  const take = t => { const d = Float32Array.from(t.data); t.dispose?.(); return d; };
  if (mode === 'capi') return { embedding: take(out.image_embeds) };
  const [, queries, classes] = out.logits.dims;
  return { queries, classes, logits: take(out.logits), boxes: take(out.pred_boxes) };
}

onmessage = async ({ data: msg }) => {
  const t = performance.now();
  try {
    const result = await (msg.type === 'load' ? load(msg) : run(msg));
    postMessage({ type: 'done', result, ms: performance.now() - t });
  } catch (e) {
    postMessage({ type: 'error', message: String(e?.message || e) });
  }
};
