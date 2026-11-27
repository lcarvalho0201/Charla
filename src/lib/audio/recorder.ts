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

export function recordingToFile(rec: Recording): File {
  const ext = rec.mimeType.includes('webm') ? 'webm' : 'm4a'
  return new File([rec.blob], `recording.${ext}`, { type: rec.mimeType })
}
