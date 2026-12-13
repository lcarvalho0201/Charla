// One spoken answer through the engine chain (SPEC §2.1): on-device Whisper → Web Speech (online, only
// when Whisper is unavailable or chosen) → no transcript (the caller offers self-grading).
// Whisper runs on the recording, so the learner can also replay what they said.
import type { MicSession } from '../audio/mic'
import { decodeTo16kMono } from '../audio/mic'
import type { SpeechEngine } from '../db'
import type { LanguageConfig } from '../languages'
import { engine, transcribe } from './engine.svelte'
import type { GradeEngine } from './grade'
import { listenWithWebSpeech, webSpeechAvailable } from './webspeech'

export interface Heard {
  /** null = no engine could transcribe (self-grade); '' = nothing intelligible */
  transcript: string | null
  engine: GradeEngine | null
  heardSpeech: boolean
  /** the learner's recording, for replay (Whisper path only) */
  recording?: Blob
}

export interface Listening {
  result: Promise<Heard>
  /** stop early (manual tap) */
  stop: () => void
}

const useWebSpeech = (choice: SpeechEngine) =>
  navigator.onLine && webSpeechAvailable() && (choice === 'webspeech' || (choice === 'auto' && engine.status === 'failed'))

/** `onRecorded` fires when the learner stops talking, before transcription (to show "Checking…"). */
/** Whether this choice will run on-device Whisper (so the engine should be warmed up). */
export const needsEngine = (choice: SpeechEngine) => choice === 'auto' || choice === 'whisper' || (choice === 'webspeech' && !navigator.onLine)

export function listen(mic: MicSession, lang: LanguageConfig, choice: SpeechEngine, onRecorded?: () => void): Listening {
  if (useWebSpeech(choice)) {
    mic.close() // Safari's recognizer captures audio itself; don't hold a second stream
    const ws = listenWithWebSpeech(lang.webSpeechLang)
    const result = ws.result.finally(() => onRecorded?.()).then(
      (r): Heard => ({ transcript: r.alternatives[0]?.transcript ?? '', engine: 'webspeech', heardSpeech: true }),
      (e: Error): Heard =>
        /no.?speech|No speech recognized/i.test(e.message)
          ? { transcript: '', engine: 'webspeech', heardSpeech: false }
          : { transcript: null, engine: null, heardSpeech: true },
    )
    return { result, stop: ws.stop }
  }

  const result = (async (): Promise<Heard> => {
    const rec = await mic.record()
    onRecorded?.()
    if (!rec.heardSpeech) return { transcript: '', engine: null, heardSpeech: false, recording: rec.blob }
    if (choice === 'self') return { transcript: null, engine: null, heardSpeech: true, recording: rec.blob }
    const model = engine.model
    const r = await transcribe(await decodeTo16kMono(rec.blob), lang.whisperLang)
    return { transcript: r?.text ?? null, engine: r ? (`whisper-${model}` as GradeEngine) : null, heardSpeech: true, recording: rec.blob }
  })()
  return { result, stop: () => mic.stop() }
}
