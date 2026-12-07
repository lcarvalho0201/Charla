// The speech engine's static files, shared by the app (offline download) and scripts/prepare-assets.mjs.
export type GpuModel = 'base' | 'tiny'

// Pinned revisions so a model update upstream can't silently change grading.
export const MODEL_REVISIONS: Record<GpuModel, string> = {
  base: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
  tiny: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7',
}

// "Lite" variant: fp16 encoder (GPU) + 8-bit decoder (WASM).
export const MODEL_FILES = [
  'config.json',
  'generation_config.json',
  'preprocessor_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'onnx/encoder_model_fp16.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
]

export type OrtRuntime = 'jspi' | 'asyncify'

// JSPI runtime is 17 MB vs 27 MB for asyncify, so prefer it where supported.
export const ortRuntime = (): OrtRuntime => ('Suspending' in WebAssembly ? 'jspi' : 'asyncify')

export const ortFile = (runtime: OrtRuntime, ext: 'mjs' | 'wasm') => `ort-wasm-simd-threaded.${runtime}.${ext}`

/** Every URL the engine fetches for one model; storing these makes it work offline. */
export const engineUrls = (model: GpuModel, runtime: OrtRuntime = ortRuntime()) => [
  ...MODEL_FILES.map((f) => `/models/whisper-${model}/${f}`),
  `/ort/${ortFile(runtime, 'mjs')}`,
  `/ort/${ortFile(runtime, 'wasm')}`,
]
