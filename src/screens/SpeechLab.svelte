<script lang="ts">
  // Phase 1 spike (PLAN.md): measure on-device recognition on the real phone before building on it.
  import { onMount } from 'svelte'
  import { app } from '../lib/app-state.svelte'
  import { Recorder, decodeTo16kMono, recordingToFile, type Recording } from '../lib/audio/recorder'
  import { formatBytes, isStandalone, storageInfo, wasmSimdSupported } from '../lib/device'
  import { LANGUAGES, getLanguage } from '../lib/languages'
  import { compareWords, type Comparison } from '../lib/speech/compare'
  import { listenWithWebSpeech, webSpeechAvailable } from '../lib/speech/webspeech'
  import { gpuAvailable, setTrace, takeCrashTrace, terminateGpu, transcribeWithGpu, type GpuModel, type GpuVariant } from '../lib/speech/gpu'
  import { MODEL_FILES, modelCached, transcribeWithWhisper, unloadWhisper, whisperAvailable, type WhisperModel } from '../lib/speech/whisper'

  interface Run {
    engine: string
    text: string
    ms: string
    comparison: Comparison
    error?: string
  }

  let langCode = $state(app.settings?.activeLang ?? 'es-419')
  const lang = $derived(getLanguage(langCode)!)
  let expected = $state(getLanguage(app.settings?.activeLang ?? 'es-419')?.sampleSentence ?? '')
  let recording = $state<Recording | null>(null)
  let audioUrl = $state<string | null>(null)
  let isRecording = $state(false)
  let busy = $state<string | null>(null)
  const RUNS_KEY = 'charla.lab.runs'
  let runs = $state<Run[]>(loadRuns())

  function loadRuns(): Run[] {
    try {
      return JSON.parse(localStorage.getItem(RUNS_KEY) ?? '[]')
    } catch {
      return []
    }
  }

  // Saved on every change so results survive iOS killing the page.
  $effect(() => {
    try {
      localStorage.setItem(RUNS_KEY, JSON.stringify(runs.slice(0, 20)))
    } catch {
      /* storage unavailable */
    }
  })
  let cached = $state<Record<WhisperModel, boolean>>({ tiny: false, base: false })
  let diag = $state<Record<string, string>>({})
  let voices = $state<SpeechSynthesisVoice[]>([])
  let wasmLog = $state<string[]>([])
  let copied = $state(false)
  const crash = takeCrashTrace()

  const recorder = new Recorder()
  const whisper = whisperAvailable()

  function changeLang(code: string) {
    langCode = code
    expected = getLanguage(code)?.sampleSentence ?? ''
    loadVoices()
  }

  function loadVoices() {
    const all = speechSynthesis.getVoices()
    const base = lang.whisperLang
    voices = all.filter((v) => v.lang.toLowerCase().startsWith(base))
  }

  async function gpuSummary(): Promise<string> {
    const gpu = (navigator as Navigator & { gpu?: GPU }).gpu
    if (!gpu) return 'no'
    const adapter = await gpu.requestAdapter().catch(() => null)
    if (!adapter) return 'API present, no adapter'
    const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`
    return `yes · shader-f16 ${adapter.features.has('shader-f16')} · maxBuffer ${mb(adapter.limits.maxBufferSize)} · maxStorageBinding ${mb(adapter.limits.maxStorageBufferBindingSize)}`
  }

  onMount(async () => {
    const s = await storageInfo()
    diag = {
      'Home screen app': isStandalone() ? 'yes' : 'no',
      'Cross-origin isolated': String(crossOriginIsolated),
      SharedArrayBuffer: String(typeof SharedArrayBuffer !== 'undefined'),
      'WASM SIMD': String(wasmSimdSupported()),
      'CPU threads': String(navigator.hardwareConcurrency ?? '?'),
      WebGPU: await gpuSummary(),
      'Web Speech API': String(webSpeechAvailable()),
      Online: String(navigator.onLine),
      'Storage used / quota': `${formatBytes(s.usage)} / ${formatBytes(s.quota)}`,
      'User agent': navigator.userAgent,
    }
    cached = { tiny: await modelCached('tiny'), base: await modelCached('base') }
    loadVoices()
    speechSynthesis.onvoiceschanged = loadVoices
  })

  async function toggleRecord() {
    if (isRecording) {
      recording = await recorder.stop()
      isRecording = false
      if (audioUrl) URL.revokeObjectURL(audioUrl)
      audioUrl = URL.createObjectURL(recording.blob)
    } else {
      try {
        await recorder.start()
        isRecording = true
      } catch (e) {
        alert(`Microphone unavailable: ${(e as Error).message}`)
      }
    }
  }

  async function runWhisper(model: WhisperModel) {
    if (!recording) return
    terminateGpu() // only one engine in memory at a time
    busy = `whisper-${model}`
    wasmLog = []
    try {
      const out = await transcribeWithWhisper(recordingToFile(recording), model, lang.whisperLang, (m) => {
        wasmLog = [...wasmLog.slice(-30), m]
      })
      runs = [
        {
          engine: `Whisper CPU ${model}`,
          text: out.text,
          ms: `load ${Math.round(out.timing.loadMs)} ms · transcribe ${Math.round(out.timing.transcribeMs)} ms · audio ${Math.round(recording.durationMs)} ms`,
          comparison: compareWords(expected, out.text, lang.normalization.stripAccentsForGrading),
        },
        ...runs,
      ]
      cached = { ...cached, [model]: await modelCached(model) }
    } catch (e) {
      runs = [{ engine: `Whisper CPU ${model}`, text: '', ms: '', comparison: { score: 0, words: [] }, error: String((e as Error).message ?? e) }, ...runs]
    } finally {
      busy = null
    }
  }

  async function runGpu(model: GpuModel, variant: GpuVariant) {
    if (!recording) return
    unloadWhisper()
    busy = `gpu-${model}-${variant}`
    wasmLog = []
    try {
      setTrace(`decoding audio (gpu ${model}-${variant})`)
      const pcm = await decodeTo16kMono(recording.blob)
      const out = await transcribeWithGpu(pcm, model, variant, lang.whisperLang, (m) => {
        wasmLog = [...wasmLog.slice(-30), m]
      })
      runs = [
        {
          engine: `Whisper GPU ${model} ${variant}`,
          text: out.text,
          ms: `load ${Math.round(out.loadMs)} ms · transcribe ${Math.round(out.transcribeMs)} ms · audio ${Math.round(recording.durationMs)} ms`,
          comparison: compareWords(expected, out.text, lang.normalization.stripAccentsForGrading),
        },
        ...runs,
      ]
    } catch (e) {
      setTrace(null)
      runs = [{ engine: `Whisper GPU ${model} ${variant}`, text: '', ms: '', comparison: { score: 0, words: [] }, error: String((e as Error).message ?? e) }, ...runs]
    } finally {
      busy = null
    }
  }

  async function runWebSpeech() {
    busy = 'webspeech'
    try {
      const { result } = listenWithWebSpeech(lang.webSpeechLang)
      const r = await result
      const best = r.alternatives[0]?.transcript ?? ''
      runs = [
        {
          engine: 'Web Speech (live)',
          text: r.alternatives.map((a) => `${a.transcript} (${a.confidence.toFixed(2)})`).join(' | '),
          ms: `${Math.round(r.ms)} ms incl. speaking · ${navigator.onLine ? 'online' : 'offline'}`,
          comparison: compareWords(expected, best, lang.normalization.stripAccentsForGrading),
        },
        ...runs,
      ]
    } catch (e) {
      runs = [{ engine: 'Web Speech (live)', text: '', ms: navigator.onLine ? 'online' : 'offline', comparison: { score: 0, words: [] }, error: (e as Error).message }, ...runs]
    } finally {
      busy = null
    }
  }

  function speak(voice?: SpeechSynthesisVoice) {
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(expected)
    u.lang = lang.webSpeechLang
    if (voice) u.voice = voice
    speechSynthesis.speak(u)
  }

  async function copyReport() {
    const lines = [
      `Charla speech lab · ${new Date().toISOString()} · ${lang.name}`,
      ...(crash ? [`PREVIOUS GPU RUN CRASHED at: ${crash.stage} (${crash.at})`] : []),
      ...Object.entries(diag).map(([k, v]) => `${k}: ${v}`),
      `Models cached: tiny=${cached.tiny} base=${cached.base}`,
      `Voices (${lang.whisperLang}): ${voices.map((v) => `${v.name} [${v.lang}]${v.localService ? '' : ' (network)'}`).join(', ') || 'none'}`,
      `Expected: ${expected}`,
      ...runs.map((r) => `${r.engine}: "${r.text}" · ${r.ms} · score ${(r.comparison.score * 100).toFixed(0)}%${r.error ? ` · ERROR ${r.error}` : ''}`),
    ]
    await navigator.clipboard.writeText(lines.join('\n'))
    copied = true
    setTimeout(() => (copied = false), 2000)
  }
</script>

<h1>Speech lab</h1>
<p class="muted small">A test bench for comparing speech engines on this phone. In real lessons, grading runs automatically after you speak. Record a sentence, run each engine, then tap "Copy report" and paste it to Claude.</p>

{#if crash}
  <p class="banner">The last GPU run crashed the page during: <strong>{crash.stage}</strong>. This is included in the report.</p>
{/if}

<section class="card">
  <label class="small muted" for="lang">Language</label>
  <select id="lang" value={langCode} onchange={(e) => changeLang((e.target as HTMLSelectElement).value)}>
    {#each LANGUAGES as l (l.code)}<option value={l.code}>{l.flag} {l.name}</option>{/each}
  </select>
  <label class="small muted" for="expected">Say this (or edit it)</label>
  <input id="expected" type="text" bind:value={expected} />
</section>

<button class="mic" class:live={isRecording} onclick={toggleRecord} disabled={!!busy}>
  {isRecording ? '■ Stop' : recording ? '🎙️ Record again' : '🎙️ Record'}
</button>
{#if audioUrl && !isRecording}
  <audio src={audioUrl} controls class="playback"></audio>
{/if}

<h2>Engines</h2>
<section class="card">
  {#if !whisper.ok}<p class="bad small">Whisper unavailable: {whisper.reason}</p>{/if}
  <p class="small muted label">GPU lite: GPU encoder + small CPU decoder (tiny ≈ 45 MB, base ≈ 95 MB download)</p>
  <div class="row">
    {#each ['tiny', 'base'] as const as m (m)}
      <button onclick={() => runGpu(m, 'lite')} disabled={!recording || !!busy || !gpuAvailable()}>
        {busy === `gpu-${m}-lite` ? 'Working…' : `${m} lite`}
      </button>
    {/each}
  </div>
  <p class="small muted label">GPU full (base crashed on iPhone 15)</p>
  <div class="row">
    {#each ['tiny', 'base'] as const as m (m)}
      <button onclick={() => runGpu(m, 'full')} disabled={!recording || !!busy || !gpuAvailable()}>
        {busy === `gpu-${m}-full` ? 'Working…' : `${m} full`}
      </button>
    {/each}
  </div>
  <p class="small muted label">CPU (whisper.cpp)</p>
  <div class="row">
    {#each ['tiny', 'base'] as const as m (m)}
      <button onclick={() => runWhisper(m)} disabled={!recording || !!busy || !whisper.ok}>
        {busy === `whisper-${m}` ? 'Working…' : `CPU ${m}`}
      </button>
    {/each}
  </div>
  <p class="small muted">
    First run downloads the model ({MODEL_FILES.tiny.approxMB} MB / {MODEL_FILES.base.approxMB} MB), then it works offline.
    Cached: tiny {cached.tiny ? '✓' : '—'} · base {cached.base ? '✓' : '—'}
  </p>
  <button class="block" onclick={runWebSpeech} disabled={!!busy || !webSpeechAvailable()}>
    {busy === 'webspeech' ? 'Listening… speak now' : 'Web Speech API (speak live)'}
  </button>
</section>

{#each runs as r, i (i)}
  <section class="card">
    <div class="run-head">
      <strong>{r.engine}</strong>
      {#if !r.error}<span class={r.comparison.score >= 0.85 ? 'ok' : r.comparison.score >= 0.6 ? 'warn' : 'bad'}>{Math.round(r.comparison.score * 100)}%</span>{/if}
    </div>
    {#if r.error}
      <p class="bad small">{r.error}</p>
    {:else}
      <p>“{r.text}”</p>
      <p class="words">
        {#each r.comparison.words as w, j (j)}
          <span class={w.status}>{w.status === 'extra' ? `+${w.heard}` : w.status === 'substituted' ? `${w.expected}→${w.heard}` : w.expected}</span>
        {/each}
      </p>
    {/if}
    <p class="small muted">{r.ms}</p>
  </section>
{/each}

{#if wasmLog.length && busy}
  <pre class="log">{wasmLog.join('\n')}</pre>
{/if}

<h2>Voices (text-to-speech fallback)</h2>
<section class="card">
  {#if voices.length}
    <ul class="voices">
      {#each voices as v (v.voiceURI)}
        <li><button onclick={() => speak(v)}>▶ {v.name} <span class="muted small">{v.lang}{v.localService ? '' : ' · network'}</span></button></li>
      {/each}
    </ul>
  {:else}
    <p class="small muted">No {lang.name} voices found. On iPhone: Settings → Accessibility → Spoken Content → Voices → {lang.name}.</p>
  {/if}
</section>

<h2>Device</h2>
<section class="card">
  <dl class="kv">
    {#each Object.entries(diag) as [k, v] (k)}<dt>{k}</dt><dd class="small">{v}</dd>{/each}
  </dl>
</section>

<button class="primary block" onclick={copyReport}>{copied ? 'Copied ✓' : 'Copy report'}</button>
{#if runs.length}<button class="block clear" onclick={() => (runs = [])}>Clear results</button>{/if}

<style>
  label {
    display: block;
    margin: 8px 0 4px;
  }
  label:first-child {
    margin-top: 0;
  }
  .mic {
    width: 100%;
    min-height: 88px;
    font-size: 22px;
    border-radius: 24px;
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
  }
  .mic.live {
    background: var(--bad);
    border-color: var(--bad);
    animation: pulse 1.2s infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.75;
    }
  }
  .playback {
    width: 100%;
    margin-top: 12px;
  }
  .run-head {
    display: flex;
    justify-content: space-between;
    margin-bottom: 6px;
  }
  .words {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    font-size: 15px;
  }
  .words .match {
    color: var(--ok);
  }
  .words .missed {
    color: var(--bad);
    text-decoration: line-through;
  }
  .words .substituted {
    color: var(--warn);
  }
  .words .extra {
    color: var(--muted);
  }
  .voices {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .voices button {
    width: 100%;
    justify-content: flex-start;
    font-weight: 500;
  }
  .log {
    font-size: 11px;
    white-space: pre-wrap;
    max-height: 160px;
    overflow: auto;
    background: var(--surface-2);
    padding: 8px;
    border-radius: 8px;
  }
  .clear {
    margin-top: 8px;
  }
  .label {
    margin: 12px 0 6px;
  }
  .label:first-of-type {
    margin-top: 0;
  }
  .row + .small,
  .small + .block {
    margin-top: 8px;
  }
</style>
