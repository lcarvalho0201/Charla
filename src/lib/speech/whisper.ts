// On-device recognition with whisper.cpp WASM via Transcribe.js (SPEC §2.1).
// One model is kept in memory at a time; switching models frees the previous one.
import { FileTranscriber, type TranscribeResult } from '@transcribe/transcriber'
import { wasmSimdSupported } from '../device'

export type WhisperModel = 'tiny' | 'base'

export const MODEL_FILES: Record<WhisperModel, { url: string; approxMB: number }> = {
  tiny: { url: '/models/ggml-tiny-q5_1.bin', approxMB: 31 },
  base: { url: '/models/ggml-base-q5_1.bin', approxMB: 57 },
}

export interface WhisperTiming {
  loadMs: number // wasm init + model read (0 when already loaded)
  transcribeMs: number
}

export interface WhisperOutput {
  text: string
  words: { text: string; p: number }[]
  timing: WhisperTiming
}

let current: { model: WhisperModel; transcriber: FileTranscriber } | null = null

export function whisperAvailable(): { ok: boolean; reason?: string } {
  if (!crossOriginIsolated) return { ok: false, reason: 'Page is not cross-origin isolated (COOP/COEP headers missing).' }
  if (typeof SharedArrayBuffer === 'undefined') return { ok: false, reason: 'SharedArrayBuffer is unavailable.' }
  return { ok: true }
}

async function load(model: WhisperModel, log?: (msg: string) => void): Promise<number> {
  if (current?.model === model) return 0
  unloadWhisper()
  const t0 = performance.now()
  // Served from public/ as-is (it spawns pthread workers from its own URL), so keep it out of the bundler
  // by importing an absolute URL built at runtime.
  const file = wasmSimdSupported() ? 'shout.wasm.js' : 'shout.wasm_no-simd.js'
  const script = new URL(`/vendor/shout/${file}`, location.origin).href
  const { default: createModule } = await import(/* @vite-ignore */ script)
  const transcriber = new FileTranscriber({
    createModule,
    model: MODEL_FILES[model].url,
    print: (m: string) => log?.(m),
    printErr: (m: string) => log?.(m),
  })
  await transcriber.init()
  current = { model, transcriber }
  return performance.now() - t0
}

export async function transcribeWithWhisper(
  audio: File,
  model: WhisperModel,
  lang: string,
  log?: (msg: string) => void,
): Promise<WhisperOutput> {
  const loadMs = await load(model, log)
  const t0 = performance.now()
  const result: TranscribeResult = await current!.transcriber.transcribe(audio, {
    lang,
    suppress_non_speech: true,
  })
  const transcribeMs = performance.now() - t0
  const segments = result.transcription ?? []
  return {
    text: segments.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim(),
    words: segments
      .flatMap((s) => s.tokens ?? [])
      .filter((t) => !/^\[.*\]$/.test(t.text.trim()) && t.text.trim())
      .map((t) => ({ text: t.text, p: t.p })),
    timing: { loadMs, transcribeMs },
  }
}

export function unloadWhisper(): void {
  current?.transcriber.destroy()
  current = null
}

/** True when the model file is already in the service-worker cache (works offline). */
export async function modelCached(model: WhisperModel): Promise<boolean> {
  if (!('caches' in window)) return false
  const cache = await caches.open('models')
  return !!(await cache.match(MODEL_FILES[model].url))
}
