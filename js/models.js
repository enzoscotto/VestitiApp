// The two models, with pinned versions: the same files every time.
// The weights are downloaded from Hugging Face once and stay in the browser cache CACHE.
export const CACHE = 'vestiti-modelli';

export const MODELS = {
  capi: {
    name: 'Marqo-FashionSigLIP', repo: 'Marqo/marqo-fashionSigLIP', revision: 'c56244cc94f92419e8369fa71efdaf403b124ce8',
    file: 'vision_model', sizes: { q8: 94, q4: 61, q4f16: 54 },
  },
  outfit: {
    name: 'yolos-fashionpedia', repo: 'onnx-community/yolos-fashionpedia-ONNX', revision: '3a222b407d2d133b20bcab308559223dfb2d706b',
    file: 'model', sizes: { q8: 57, q4: 49, q4f16: 30 },
  },
};
const SUFFIX = { q8: '_quantized', q4: '_q4', q4f16: '_q4f16' };
export const modelUrl = (m, dtype) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/onnx/${m.file}${SUFFIX[dtype]}.onnx`;
