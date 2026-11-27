// Main-thread client for gpu.worker.ts.
import type { GpuRequest, GpuResponse, GpuVariant } from './gpu.worker'

export type { GpuVariant }

export type GpuModel = 'tiny' | 'base'

let worker: Worker | null = null

function getWorker(): Worker {
  worker ??= new Worker(new URL('./gpu.worker.ts', import.meta.url), { type: 'module' })
  return worker
}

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

function request(msg: GpuRequest, onProgress?: (m: string) => void): Promise<GpuResponse> {
  const w = getWorker()
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<GpuResponse>) => {
      const r = e.data
      if (r.type === 'progress') onProgress?.(r.message)
      else if (r.type === 'stage') setTrace(r.stage)
      else if (r.type === 'error') reject(new Error(r.message))
      else resolve(r)
    }
    w.onerror = (e) => reject(new Error(e.message || 'GPU worker crashed'))
    w.postMessage(msg)
  })
}

export function gpuAvailable(): boolean {
  return 'gpu' in navigator
}

export async function transcribeWithGpu(
  audio: Float32Array,
  model: GpuModel,
  variant: GpuVariant,
  lang: string,
  onProgress?: (m: string) => void,
): Promise<{ text: string; loadMs: number; transcribeMs: number }> {
  setTrace(`starting worker (${model}-${variant})`)
  const loaded = await request({ type: 'load', model, variant }, onProgress)
  const result = await request({ type: 'transcribe', audio, lang })
  setTrace(null)
  if (loaded.type !== 'loaded' || result.type !== 'result') throw new Error('Unexpected worker reply')
  return { text: result.text, loadMs: loaded.ms, transcribeMs: result.ms }
}

/** Frees GPU memory (e.g. before switching to the CPU engine). */
export function terminateGpu(): void {
  setTrace(null)
  worker?.terminate()
  worker = null
}
