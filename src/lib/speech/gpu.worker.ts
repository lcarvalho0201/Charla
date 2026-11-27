// Whisper on the GPU (WebGPU) via transformers.js, in a worker so the UI stays responsive.
// A worker holds exactly one model; to switch models the client terminates it and starts a new one,
// which is the only reliable way to hand WASM and GPU memory back to iOS.
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'

export type GpuModel = 'tiny' | 'base'

// full: encoder fp32 + decoder q4, both on the GPU (base crashed iOS: its q4 decoder is 124 MB).
// lite: encoder fp16 on the GPU (fp32 without shader-f16) + 8-bit decoder on the CPU, about half the memory.
export type GpuVariant = 'full' | 'lite'

export type GpuRequest =
  | { type: 'load'; model: GpuModel; variant: GpuVariant }
  | { type: 'transcribe'; audio: Float32Array; lang: string }

export type GpuResponse =
  | { type: 'progress'; message: string }
  | { type: 'stage'; stage: string }
  | { type: 'loaded'; ms: number; runtime: string }
  | { type: 'result'; text: string; ms: number }
  | { type: 'error'; message: string }

// Load ONNX Runtime from our own origin (offline, no CDN). The JSPI build is 17 MB vs 27 MB for
// asyncify, so prefer it where the browser supports WebAssembly.Suspending.
const RUNTIME = 'Suspending' in WebAssembly ? 'jspi' : 'asyncify'
const onnx = env.backends.onnx
if (onnx?.wasm) {
  onnx.wasm.wasmPaths = {
    mjs: `/ort/ort-wasm-simd-threaded.${RUNTIME}.mjs`,
    wasm: `/ort/ort-wasm-simd-threaded.${RUNTIME}.wasm`,
  }
  // The GPU does the heavy work; one CPU thread avoids a large shared-memory reservation.
  onnx.wasm.numThreads = 1
}
env.allowLocalModels = false

let asr: AutomaticSpeechRecognitionPipeline | null = null

const post = (m: GpuResponse) => self.postMessage(m)

async function modelOptions(variant: GpuVariant) {
  if (variant === 'full') {
    return { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } } as const
  }
  const adapter = await navigator.gpu?.requestAdapter()
  return {
    device: { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
    dtype: { encoder_model: adapter?.features.has('shader-f16') ? 'fp16' : 'fp32', decoder_model_merged: 'q8' },
  } as const
}

self.onmessage = async (e: MessageEvent<GpuRequest>) => {
  const msg = e.data
  try {
    if (msg.type === 'load') {
      const key = `${msg.model}-${msg.variant}`
      const t0 = performance.now()
      post({ type: 'stage', stage: `load ${key}: downloading / reading cache` })
      let lastFile = ''
      asr = (await pipeline('automatic-speech-recognition', `onnx-community/whisper-${msg.model}`, {
        ...(await modelOptions(msg.variant)),
        progress_callback: (p: { status: string; file?: string; progress?: number }) => {
          if (p.status === 'progress' && p.file) post({ type: 'progress', message: `${p.file} ${Math.round(p.progress ?? 0)}%` })
          if (p.file && p.file !== lastFile) {
            lastFile = p.file
            post({ type: 'stage', stage: `load ${key}: ${p.file}` })
          }
          if (p.status === 'done' && p.file?.endsWith('.onnx')) post({ type: 'stage', stage: `load ${key}: creating session after ${p.file}` })
        },
      })) as AutomaticSpeechRecognitionPipeline
      post({ type: 'loaded', ms: performance.now() - t0, runtime: RUNTIME })
    } else {
      if (!asr) throw new Error('Model not loaded')
      post({ type: 'stage', stage: 'transcribing' })
      const t0 = performance.now()
      const out = await asr(msg.audio, { language: msg.lang, task: 'transcribe' })
      const text = (Array.isArray(out) ? out[0] : out).text.trim()
      post({ type: 'result', text, ms: performance.now() - t0 })
    }
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err) })
  }
}
