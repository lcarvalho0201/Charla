// Whisper on the GPU (WebGPU) via transformers.js, in a worker so the UI stays responsive.
// Phase 1 spike: models and the ONNX runtime are fetched from Hugging Face / jsDelivr on first use
// and kept in the browser cache. Self-hosting them for guaranteed offline use comes after the device test.
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'

// The GPU does the heavy work; a single CPU thread avoids the large shared-memory
// reservation that threaded WASM makes, a suspected cause of iOS killing the page.
if (env.backends.onnx?.wasm) env.backends.onnx.wasm.numThreads = 1

export type GpuRequest =
  | { type: 'load'; model: 'tiny' | 'base'; variant: GpuVariant }
  | { type: 'transcribe'; audio: Float32Array; lang: string }

// full: encoder fp32 + decoder q4, both on the GPU (crashed iOS for base: the q4 decoder is 124 MB).
// lite: encoder fp16 on the GPU (fp32 if shader-f16 is missing) + 8-bit decoder on the CPU, about half the memory.
export type GpuVariant = 'full' | 'lite'

export type GpuResponse =
  | { type: 'progress'; message: string }
  | { type: 'stage'; stage: string }
  | { type: 'loaded'; ms: number }
  | { type: 'result'; text: string; ms: number }
  | { type: 'error'; message: string }

let asr: AutomaticSpeechRecognitionPipeline | null = null
let loadedModel: string | null = null

async function hasShaderF16(): Promise<boolean> {
  const adapter = await (navigator as Navigator & { gpu?: GPU }).gpu?.requestAdapter()
  return !!adapter?.features.has('shader-f16')
}

async function modelOptions(variant: GpuVariant) {
  if (variant === 'full') {
    return { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } } as const
  }
  return {
    device: { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
    dtype: { encoder_model: (await hasShaderF16()) ? 'fp16' : 'fp32', decoder_model_merged: 'q8' },
  } as const
}

const post = (m: GpuResponse) => self.postMessage(m)

self.onmessage = async (e: MessageEvent<GpuRequest>) => {
  const msg = e.data
  try {
    if (msg.type === 'load') {
      const key = `${msg.model}-${msg.variant}`
      if (loadedModel === key && asr) return post({ type: 'loaded', ms: 0 })
      await asr?.dispose()
      asr = null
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
      loadedModel = key
      post({ type: 'loaded', ms: performance.now() - t0 })
    } else if (msg.type === 'transcribe') {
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
