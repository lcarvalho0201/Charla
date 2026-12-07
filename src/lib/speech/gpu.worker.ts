// Whisper on the GPU (WebGPU) via transformers.js, in a worker so the UI stays responsive.
// A worker holds exactly one model; to switch models the client terminates it and starts a new one,
// which is the only reliable way to hand WASM and GPU memory back to iOS.
//
// "Lite" configuration (chosen after iPhone 15 tests): fp16 encoder on the GPU + 8-bit decoder on one
// CPU thread. base: 0.95 s per sentence on the phone; the all-GPU q4 decoder (124 MB) crashed iOS.
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import { ortFile, ortRuntime, type GpuModel } from './files'

export type { GpuModel }

export type GpuRequest =
  | { type: 'load'; model: GpuModel }
  | { type: 'transcribe'; audio: Float32Array; lang: string }

export type GpuResponse =
  | { type: 'stage'; stage: string }
  | { type: 'loaded'; ms: number }
  | { type: 'result'; text: string; ms: number }
  | { type: 'error'; message: string }

// Everything comes from our own origin: ONNX Runtime from /ort/, models from /models/<id>/.
// The service worker caches both (see vite.config.ts), so transformers.js's own cache is off:
// it would store a second copy of every model file.
const runtime = ortRuntime()
const onnx = env.backends.onnx
if (onnx?.wasm) {
  onnx.wasm.wasmPaths = {
    mjs: `/ort/${ortFile(runtime, 'mjs')}`,
    wasm: `/ort/${ortFile(runtime, 'wasm')}`,
  }
  onnx.wasm.numThreads = 1 // the GPU does the heavy work; avoids a large shared-memory reservation
}
env.allowRemoteModels = false
env.useBrowserCache = false
env.allowLocalModels = true
env.localModelPath = '/models/'

let asr: AutomaticSpeechRecognitionPipeline | null = null

const post = (m: GpuResponse) => self.postMessage(m)

self.onmessage = async (e: MessageEvent<GpuRequest>) => {
  const msg = e.data
  try {
    if (msg.type === 'load') {
      const t0 = performance.now()
      post({ type: 'stage', stage: `load ${msg.model}` })
      let lastFile = ''
      asr = (await pipeline('automatic-speech-recognition', `whisper-${msg.model}`, {
        device: { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
        dtype: { encoder_model: 'fp16', decoder_model_merged: 'q8' },
        progress_callback: (p: { status: string; file?: string }) => {
          if (p.file && p.file !== lastFile) {
            lastFile = p.file
            post({ type: 'stage', stage: `load ${msg.model}: ${p.file}` })
          }
        },
      })) as AutomaticSpeechRecognitionPipeline
      post({ type: 'loaded', ms: performance.now() - t0 })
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
