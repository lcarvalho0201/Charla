// Safari's Web Speech API. On iOS it uses Apple's servers, so it is an optional online engine only (SPEC §2.1).

interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  continuous: boolean
  start(): void
  stop(): void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string; confidence: number }>> }) => void) | null
  onerror: ((e: { error: string; message?: string }) => void) | null
  onend: (() => void) | null
}

type Ctor = new () => SpeechRecognitionLike

function ctor(): Ctor | undefined {
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

export function webSpeechAvailable(): boolean {
  return !!ctor()
}

export interface WebSpeechResult {
  alternatives: { transcript: string; confidence: number }[]
  ms: number
}

/** Listens until the speaker stops (or `stop()` is called on the returned handle). */
export function listenWithWebSpeech(lang: string): { result: Promise<WebSpeechResult>; stop: () => void } {
  const C = ctor()
  if (!C) return { result: Promise.reject(new Error('Web Speech API not available')), stop: () => {} }
  const rec = new C()
  rec.lang = lang
  rec.interimResults = false
  rec.maxAlternatives = 3
  rec.continuous = false
  const t0 = performance.now()
  const result = new Promise<WebSpeechResult>((resolve, reject) => {
    let done = false
    rec.onresult = (e) => {
      done = true
      const first = e.results[0]
      const alternatives = Array.from({ length: first.length }, (_, i) => ({
        transcript: first[i].transcript,
        confidence: first[i].confidence,
      }))
      resolve({ alternatives, ms: performance.now() - t0 })
    }
    rec.onerror = (e) => {
      done = true
      reject(new Error(e.error + (e.message ? `: ${e.message}` : '')))
    }
    rec.onend = () => {
      if (!done) reject(new Error('No speech recognized'))
    }
  })
  rec.start()
  return { result, stop: () => rec.stop() }
}
