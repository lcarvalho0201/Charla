// Main-thread client for gpu.worker.ts. Keeps at most one worker (and so one model) alive.
import type { GpuModel, GpuRequest, GpuResponse, GpuVariant } from './gpu.worker'

export type { GpuModel, GpuVariant }

let worker: Worker | null = null
let loadedKey: string | null = null

// Breadcrumbs that survive a page reload: when iOS kills the page (usually memory),
// the next visit can report the last stage reached.
const TRACE_KEY = 'charla.gpu.trace'

export function setTrace(stage: string | null): void {
  try {
    if (stage === null) localStorage.removeItem(TRACE_KEY)
    else localStorage.setItem(TRACE_KEY, JSON.stringify({ stage, at: new Date().toISOString() }))
  } catch {
    /* storage unavailable */
  }
}

/** Returns the stage a previous run died in, then clears it. */
export function takeCrashTrace(): { stage: string; at: string } | null {
  try {
    const raw = localStorage.getItem(TRACE_KEY)
    localStorage.removeItem(TRACE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function request(w: Worker, msg: GpuRequest, transfer: Transferable[] = [], onProgress?: (m: string) => void): Promise<GpuResponse> {
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<GpuResponse>) => {
      const r = e.data
      if (r.type === 'progress') onProgress?.(r.message)
      else if (r.type === 'stage') setTrace(r.stage)
      else if (r.type === 'error') reject(new Error(r.message))
      else resolve(r)
    }
    w.onerror = (e) => reject(new Error(e.message || 'GPU worker crashed'))
    w.postMessage(msg, transfer)
  })
}

export function gpuAvailable(): boolean {
  return 'gpu' in navigator
}

/**
 * Transcribe 16 kHz mono PCM. `audio` is transferred to the worker (not copied),
 * so the caller must not use it afterwards.
 */
export async function transcribeWithGpu(
  audio: Float32Array,
  model: GpuModel,
  variant: GpuVariant,
  lang: string,
  onProgress?: (m: string) => void,
): Promise<{ text: string; loadMs: number; transcribeMs: number; runtime?: string }> {
  const key = `${model}-${variant}`
  let loadMs = 0
  let runtime: string | undefined
  if (loadedKey !== key || !worker) {
    terminateGpu() // free the previous model completely before loading another
    worker = new Worker(new URL('./gpu.worker.ts', import.meta.url), { type: 'module' })
    setTrace(`starting worker (${key})`)
    const loaded = await request(worker, { type: 'load', model, variant }, [], onProgress)
    if (loaded.type !== 'loaded') throw new Error('Unexpected worker reply')
    loadedKey = key
    loadMs = loaded.ms
    runtime = loaded.runtime
  }
  const result = await request(worker, { type: 'transcribe', audio, lang }, [audio.buffer])
  setTrace(null)
  if (result.type !== 'result') throw new Error('Unexpected worker reply')
  return { text: result.text, loadMs, transcribeMs: result.ms, runtime }
}

/** Frees all GPU and WASM memory held by the engine. */
export function terminateGpu(): void {
  setTrace(null)
  worker?.terminate()
  worker = null
  loadedKey = null
}
