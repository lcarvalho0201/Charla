// Main-thread client for gpu.worker.ts.
import type { GpuRequest, GpuResponse } from './gpu.worker'

export type GpuModel = 'tiny' | 'base'

let worker: Worker | null = null

function getWorker(): Worker {
  worker ??= new Worker(new URL('./gpu.worker.ts', import.meta.url), { type: 'module' })
  return worker
}

function request(msg: GpuRequest, onProgress?: (m: string) => void): Promise<GpuResponse> {
  const w = getWorker()
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<GpuResponse>) => {
      const r = e.data
      if (r.type === 'progress') onProgress?.(r.message)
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
  lang: string,
  onProgress?: (m: string) => void,
): Promise<{ text: string; loadMs: number; transcribeMs: number }> {
  const loaded = await request({ type: 'load', model }, onProgress)
  const result = await request({ type: 'transcribe', audio, lang })
  if (loaded.type !== 'loaded' || result.type !== 'result') throw new Error('Unexpected worker reply')
  return { text: result.text, loadMs: loaded.ms, transcribeMs: result.ms }
}

/** Frees GPU memory (e.g. before switching to the CPU engine). */
export function terminateGpu(): void {
  worker?.terminate()
  worker = null
}
