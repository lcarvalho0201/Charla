// Whisper on the GPU (WebGPU) via transformers.js, in a worker so the UI stays responsive.
// Phase 1 spike: models and the ONNX runtime are fetched from Hugging Face / jsDelivr on first use
// and kept in the browser cache. Self-hosting them for guaranteed offline use comes after the device test.
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'

// The GPU does the heavy work; a single CPU thread avoids the large shared-memory
// reservation that threaded WASM makes, a suspected cause of iOS killing the page.
if (env.backends.onnx?.wasm) env.backends.onnx.wasm.numThreads = 1

export type GpuRequest =
  | { type: 'load'; model: 'tiny' | 'base' }
  | { type: 'transcribe'; audio: Float32Array; lang: string }

export type GpuResponse =
  | { type: 'progress'; message: string }
  | { type: 'stage'; stage: string }
  | { type: 'loaded'; ms: number }
  | { type: 'result'; text: string; ms: number }
  | { type: 'error'; message: string }

let asr: AutomaticSpeechRecognitionPipeline | null = null
let loadedModel: string | null = null

const post = (m: GpuResponse) => self.postMessage(m)

self.onmessage = async (e: MessageEvent<GpuRequest>) => {
  const msg = e.data
  try {
    if (msg.type === 'load') {
      if (loadedModel === msg.model && asr) return post({ type: 'loaded', ms: 0 })
      await asr?.dispose()
      asr = null
      const t0 = performance.now()
      post({ type: 'stage', stage: `load ${msg.model}: downloading / reading cache` })
      let lastFile = ''
      asr = (await pipeline('automatic-speech-recognition', `onnx-community/whisper-${msg.model}`, {
        device: 'webgpu',
        dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
        progress_callback: (p: { status: string; file?: string; progress?: number }) => {
          if (p.status === 'progress' && p.file) post({ type: 'progress', message: `${p.file} ${Math.round(p.progress ?? 0)}%` })
          if (p.file && p.file !== lastFile) {
            lastFile = p.file
            post({ type: 'stage', stage: `load ${msg.model}: ${p.file}` })
          }
          if (p.status === 'done' && p.file?.endsWith('.onnx')) post({ type: 'stage', stage: `load ${msg.model}: creating GPU session after ${p.file}` })
        },
      })) as AutomaticSpeechRecognitionPipeline
      loadedModel = msg.model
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
