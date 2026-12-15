// Speech recognition engine (SPEC §2.1): Whisper "lite" on WebGPU in a worker.
// Speaking screens call warmUp() when they open, so the ~5 s GPU build happens in the background
// while the learner reads or listens; transcribe() waits for it if needed. release() frees everything.
// If base ever crashes the page, the next launch falls back to tiny automatically.
import { engineUrls, type GpuModel } from './files'
import type { GpuRequest, GpuResponse } from './gpu.worker'

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'failed'

export const engine = $state<{ status: EngineStatus; model: GpuModel; loadMs: number | null; error: string | null }>({
  status: 'idle',
  model: 'base',
  loadMs: null,
  error: null,
})

const TRACE_KEY = 'charla.engine.trace' // last stage reached; survives iOS killing the page
const MODEL_KEY = 'charla.engine.model' // persisted fallback choice

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* storage unavailable: run without crash memory */
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Stage a previous run died in (if any). Read once at startup. */
export const lastCrash: { stage: string; at: string } | null = (() => {
  const raw = read(TRACE_KEY)
  store(TRACE_KEY, null)
  if (!raw) return null
  const crash = JSON.parse(raw) as { stage: string; at: string; model: GpuModel }
  if (crash.model === 'base') store(MODEL_KEY, 'tiny')
  return crash
})()

engine.model = read(MODEL_KEY) === 'tiny' ? 'tiny' : 'base'

let worker: Worker | null = null
let loading: Promise<void> | null = null
// One request in flight at a time; replies resolve the current one.
let pending: { resolve: (r: GpuResponse) => void; reject: (e: Error) => void } | null = null

function trace(stage: string | null): void {
  store(TRACE_KEY, stage === null ? null : JSON.stringify({ stage, at: new Date().toISOString(), model: engine.model }))
}

function send(msg: GpuRequest, transfer: Transferable[] = []): Promise<GpuResponse> {
  return new Promise((resolve, reject) => {
    pending = { resolve, reject }
    worker!.postMessage(msg, transfer)
  })
}

function startWorker(): Worker {
  const w = new Worker(new URL('./gpu.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = (e: MessageEvent<GpuResponse>) => {
    const r = e.data
    if (r.type === 'stage') return trace(r.stage)
    const p = pending
    pending = null
    if (r.type === 'error') p?.reject(new Error(r.message))
    else p?.resolve(r)
  }
  w.onerror = (e) => {
    pending?.reject(new Error(e.message || 'Speech engine crashed'))
    pending = null
  }
  return w
}

export function engineSupported(): boolean {
  return 'gpu' in navigator
}

/** Start building the engine in the background. Safe to call repeatedly. */
export function warmUp(): Promise<void> {
  if (loading) return loading
  if (!engineSupported()) {
    engine.status = 'failed'
    engine.error = 'WebGPU is not available on this device.'
    return Promise.resolve()
  }
  engine.status = 'loading'
  engine.error = null
  worker = startWorker()
  const t0 = performance.now()
  loading = send({ type: 'load', model: engine.model })
    .then(() => {
      trace(null)
      engine.status = 'ready'
      engine.loadMs = performance.now() - t0
    })
    .catch((e: Error) => {
      trace(null)
      console.warn('Speech engine failed to start:', e.message)
      release() // the next transcribe tries a fresh build
      engine.status = 'failed'
      engine.error = e.message
    })
  return loading
}

/**
 * Transcribe 16 kHz mono PCM. Returns null when the engine is unavailable (caller falls back to
 * self-grading). `audio` is transferred to the worker, so the caller must not reuse it.
 */
export async function transcribe(audio: Float32Array, lang: string): Promise<{ text: string; ms: number } | null> {
  await warmUp()
  if (engine.status !== 'ready' || !worker) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // A worker the OS killed never answers: give up rather than wait forever.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Speech engine stopped responding')), TRANSCRIBE_TIMEOUT_MS)
    })
    const r = await Promise.race([send({ type: 'transcribe', audio, lang }, [audio.buffer]), timeout])
    trace(null)
    return r.type === 'result' ? { text: r.text, ms: r.ms } : null
  } catch (e) {
    trace(null)
    console.warn('Speech engine failed:', (e as Error).message)
    release() // drop the broken worker and its memory; the next attempt builds a fresh one
    engine.error = (e as Error).message
    return null
  } finally {
    clearTimeout(timer)
  }
}

const TRANSCRIBE_TIMEOUT_MS = 30_000 // a sentence takes about 1 s on the iPhone 15

/** Free all GPU and WASM memory (end of a speaking session). */
export function release(): void {
  worker?.terminate()
  worker = null
  loading = null
  pending = null
  engine.status = 'idle'
}

/** Clear a remembered fallback so the next warm-up tries base again. */
export function resetEngineChoice(): void {
  store(MODEL_KEY, null)
  release()
  engine.model = 'base'
}

/** True when every file the current model needs is stored on the device (works in airplane mode). */
export async function engineOffline(): Promise<boolean> {
  if (!('caches' in window)) return false
  const hits = await Promise.all(engineUrls(engine.model).map((u) => caches.match(u)))
  return hits.every(Boolean)
}

/**
 * Store the current model and the runtime this device uses (about 105 MB for base) in the same caches
 * the service worker serves them from. Files go straight from network to cache, never through JS memory.
 */
export async function downloadEngine(): Promise<void> {
  const urls = engineUrls(engine.model)
  const into = async (name: string, prefix: string) => {
    const cache = await caches.open(name)
    const missing = []
    for (const u of urls.filter((u) => u.startsWith(prefix))) if (!(await cache.match(u))) missing.push(u)
    await cache.addAll(missing)
  }
  // Cache names must match the service worker routes in vite.config.ts.
  await into('whisper', '/models/')
  await into('ort', '/ort/')
}
