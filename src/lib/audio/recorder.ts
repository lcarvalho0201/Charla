// Microphone recording. iOS Safari's MediaRecorder produces audio/mp4 (AAC).

export interface Recording {
  blob: Blob
  mimeType: string
  durationMs: number
}

const PREFERRED_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']

export class Recorder {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private startedAt = 0

  get recording(): boolean {
    return this.recorder?.state === 'recording'
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
    const mimeType = PREFERRED_TYPES.find((t) => MediaRecorder.isTypeSupported(t))
    this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined)
    this.chunks = []
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data)
    this.recorder.start()
    this.startedAt = performance.now()
  }

  stop(): Promise<Recording> {
    const recorder = this.recorder
    if (!recorder) return Promise.reject(new Error('Not recording'))
    return new Promise((resolve) => {
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || 'audio/mp4'
        resolve({
          blob: new Blob(this.chunks, { type: mimeType }),
          mimeType,
          durationMs: performance.now() - this.startedAt,
        })
        this.stream?.getTracks().forEach((t) => t.stop())
        this.stream = null
        this.recorder = null
      }
      recorder.stop()
    })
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
