// Microphone session: one getUserMedia grant per speaking session (not per recording), so iOS asks
// at most once per session and the mic indicator is off between sessions.
// Recordings stop automatically when the speaker goes quiet (simple energy-based voice detection).

export interface Recording {
  blob: Blob
  mimeType: string
  durationMs: number
  /** false when no speech was detected (stopped by the no-speech timeout) */
  heardSpeech: boolean
}

export interface RecordOptions {
  silenceMs?: number // stop after this much quiet following speech
  noSpeechMs?: number // give up if nothing is said
  maxMs?: number
}

const PREFERRED_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'] // iOS: audio/mp4 (AAC)

export class MicSession {
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private stopCurrent: (() => void) | null = null

  get open(): boolean {
    return !!this.stream
  }

  async start(): Promise<void> {
    if (this.stream) return
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
    this.ctx = new AudioContext()
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 1024
    this.ctx.createMediaStreamSource(this.stream).connect(this.analyser)
  }

  /** Record one utterance. Resolves when the speaker stops (or stop() is called). */
  async record({ silenceMs = 1200, noSpeechMs = 7000, maxMs = 15000 }: RecordOptions = {}): Promise<Recording> {
    await this.start()
    await this.ctx!.resume() // iOS suspends contexts created outside a tap
    const mimeType = PREFERRED_TYPES.find((t) => MediaRecorder.isTypeSupported(t))
    const recorder = new MediaRecorder(this.stream!, mimeType ? { mimeType } : undefined)
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)

    const samples = new Float32Array(this.analyser!.fftSize) // reused every tick
    const started = performance.now()
    let noiseFloor = 0
    let floorSamples = 0
    let speechAt = 0
    let lastLoudAt = 0

    return new Promise((resolve) => {
      let timer = 0
      const finish = () => {
        clearInterval(timer)
        this.stopCurrent = null
        if (recorder.state !== 'inactive') recorder.stop()
      }
      recorder.onstop = () =>
        resolve({
          blob: new Blob(chunks, { type: recorder.mimeType || 'audio/mp4' }),
          mimeType: recorder.mimeType || 'audio/mp4',
          durationMs: performance.now() - started,
          heardSpeech: speechAt > 0,
        })
      this.stopCurrent = finish

      timer = window.setInterval(() => {
        const now = performance.now()
        this.analyser!.getFloatTimeDomainData(samples)
        let sum = 0
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
        const rms = Math.sqrt(sum / samples.length)
        if (now - started < 300) {
          noiseFloor = (noiseFloor * floorSamples + rms) / ++floorSamples // calibrate on room noise
          return
        }
        if (rms > Math.max(0.015, noiseFloor * 3)) {
          if (!speechAt) speechAt = now
          lastLoudAt = now
        }
        const elapsed = now - started
        if ((speechAt && now - lastLoudAt > silenceMs) || (!speechAt && elapsed > noSpeechMs) || elapsed > maxMs) finish()
      }, 50)
      recorder.start()
    })
  }

  /** Stop the current recording early (manual tap). */
  stop(): void {
    this.stopCurrent?.()
  }

  /** Release the microphone (end of session / app hidden). */
  close(): void {
    this.stop()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.ctx?.close()
    this.stream = null
    this.ctx = null
    this.analyser = null
  }
}

/**
 * Decode a recording to 16 kHz mono PCM, the input Whisper expects.
 * decodeAudioData resamples to its context's rate, so a 16 kHz OfflineAudioContext decodes straight to
 * the target rate: no 48 kHz intermediate buffer, no render pass, no live AudioContext.
 */
export async function decodeTo16kMono(blob: Blob): Promise<Float32Array> {
  const decoded = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer())
  if (decoded.numberOfChannels === 1) return decoded.getChannelData(0)
  const mono = new Float32Array(decoded.length)
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const ch = decoded.getChannelData(c)
    for (let i = 0; i < mono.length; i++) mono[i] += ch[i] / decoded.numberOfChannels
  }
  return mono
}
