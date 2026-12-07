<script lang="ts">
  // Speaking test bench. Mirrors the lesson flow: the engine builds in the background when the
  // screen opens, one mic grant per visit, recording stops on silence, grading runs automatically.
  import { onDestroy, onMount } from 'svelte'
  import { app } from '../lib/app-state.svelte'
  import { MicSession, decodeTo16kMono } from '../lib/audio/mic'
  import { formatBytes, isStandalone, storageInfo } from '../lib/device'
  import { LANGUAGES, getLanguage } from '../lib/languages'
  import { compareWords, type Comparison } from '../lib/speech/compare'
  import { engine, lastCrash, release, resetEngineChoice, transcribe, warmUp } from '../lib/speech/engine.svelte'
  import { listenWithWebSpeech, webSpeechAvailable } from '../lib/speech/webspeech'

  interface Run {
    engine: string
    text: string
    ms: string
    comparison: Comparison
    error?: string
  }

  const RUNS_KEY = 'charla.lab.runs'
  let langCode = $state(app.settings?.activeLang ?? 'es-419')
  const lang = $derived(getLanguage(langCode)!)
  let expected = $state(getLanguage(app.settings?.activeLang ?? 'es-419')?.sampleSentence ?? '')
  let phase = $state<'idle' | 'recording' | 'grading'>('idle')
  let audioUrl = $state<string | null>(null)
  let runs = $state<Run[]>(loadRuns())
  let diag = $state<Record<string, string>>({})
  let voices = $state<SpeechSynthesisVoice[]>([])
  let copied = $state(false)
  let busyWebSpeech = $state(false)

  const mic = new MicSession()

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

  function addRun(run: Run) {
    runs = [run, ...runs]
  }

  function changeLang(code: string) {
    langCode = code
    expected = getLanguage(code)?.sampleSentence ?? ''
    loadVoices()
  }

  function loadVoices() {
    voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang.whisperLang))
  }

  async function gpuSummary(): Promise<string> {
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null)
    if (!adapter) return 'gpu' in navigator ? 'API present, no adapter' : 'no'
    return `yes · shader-f16 ${adapter.features.has('shader-f16')}`
  }

  // Release the mic when the app is hidden (removes the iOS mic indicator); re-acquired on next tap.
  function onVisibility() {
    if (document.hidden) mic.close()
  }

  onMount(async () => {
    warmUp() // build the engine in the background while the screen is in use
    document.addEventListener('visibilitychange', onVisibility)
    loadVoices()
    speechSynthesis.onvoiceschanged = loadVoices
    const s = await storageInfo()
    diag = {
      'Home screen app': isStandalone() ? 'yes' : 'no',
      WebGPU: await gpuSummary(),
      'WASM JSPI (17 MB runtime)': String('Suspending' in WebAssembly),
      'Web Speech API': String(webSpeechAvailable()),
      Online: String(navigator.onLine),
      'Storage used / quota': `${formatBytes(s.usage)} / ${formatBytes(s.quota)}`,
      'User agent': navigator.userAgent,
    }
  })

  onDestroy(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    speechSynthesis.onvoiceschanged = null
    mic.close()
    release() // leaving the speaking screen frees the model
    if (audioUrl) URL.revokeObjectURL(audioUrl)
  })

  async function speakAndGrade() {
    if (phase === 'recording') return mic.stop()
    if (phase !== 'idle') return
    phase = 'recording'
    let rec
    try {
      rec = await mic.record()
    } catch (e) {
      phase = 'idle'
      return alert(`Microphone unavailable: ${(e as Error).message}`)
    }
    if (audioUrl) URL.revokeObjectURL(audioUrl)
    audioUrl = URL.createObjectURL(rec.blob)
    const label = `Whisper ${engine.model}`
    if (!rec.heardSpeech) {
      phase = 'idle'
      return addRun({ engine: label, text: '', ms: '', comparison: { score: 0, words: [] }, error: "Didn't catch that. Try again, or self-grade." })
    }
    phase = 'grading'
    const waitStart = performance.now()
    const result = await transcribe(await decodeTo16kMono(rec.blob), lang.whisperLang)
    const waited = performance.now() - waitStart
    phase = 'idle'
    if (!result) {
      return addRun({ engine: label, text: '', ms: '', comparison: { score: 0, words: [] }, error: `Engine unavailable (${engine.error ?? 'unknown'}). Self-grade.` })
    }
    addRun({
      engine: label,
      text: result.text,
      ms: `speech ${Math.round(rec.durationMs)} ms · transcribe ${Math.round(result.ms)} ms · wait after speaking ${Math.round(waited)} ms`,
      comparison: compareWords(expected, result.text, lang.normalization.stripAccentsForGrading),
    })
  }

  async function runWebSpeech() {
    busyWebSpeech = true
    try {
      const r = await listenWithWebSpeech(lang.webSpeechLang).result
      const best = r.alternatives[0]?.transcript ?? ''
      addRun({
        engine: 'Web Speech (live)',
        text: r.alternatives.map((a) => `${a.transcript} (${a.confidence.toFixed(2)})`).join(' | '),
        ms: `${Math.round(r.ms)} ms incl. speaking · ${navigator.onLine ? 'online' : 'offline'}`,
        comparison: compareWords(expected, best, lang.normalization.stripAccentsForGrading),
      })
    } catch (e) {
      addRun({ engine: 'Web Speech (live)', text: '', ms: navigator.onLine ? 'online' : 'offline', comparison: { score: 0, words: [] }, error: (e as Error).message })
    } finally {
      busyWebSpeech = false
    }
  }

  function speak(voice: SpeechSynthesisVoice) {
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(expected)
    u.lang = lang.webSpeechLang
    u.voice = voice
    speechSynthesis.speak(u)
  }

  async function copyReport() {
    const lines = [
      `Charla speech lab · ${new Date().toISOString()} · ${lang.name}`,
      ...(lastCrash ? [`PREVIOUS RUN CRASHED at: ${lastCrash.stage} (${lastCrash.at})`] : []),
      `Engine: whisper-${engine.model} lite · ${engine.status}${engine.loadMs ? ` · built in ${Math.round(engine.loadMs)} ms` : ''}${engine.error ? ` · ${engine.error}` : ''}`,
      ...Object.entries(diag).map(([k, v]) => `${k}: ${v}`),
      `Voices (${lang.whisperLang}): ${voices.map((v) => `${v.name} [${v.lang}]`).join(', ') || 'none'}`,
      `Expected: ${expected}`,
      ...runs.map((r) => `${r.engine}: "${r.text}" · ${r.ms} · score ${(r.comparison.score * 100).toFixed(0)}%${r.error ? ` · ${r.error}` : ''}`),
    ]
    await navigator.clipboard.writeText(lines.join('\n'))
    copied = true
    setTimeout(() => (copied = false), 2000)
  }

  const statusText = $derived(
    {
      idle: 'Speech engine: not started',
      loading: 'Speech engine: preparing in the background…',
      ready: `Speech engine: ready${engine.loadMs ? ` (built in ${(engine.loadMs / 1000).toFixed(1)} s)` : ''}`,
      failed: navigator.onLine
        ? `Speech engine unavailable: ${engine.error}. You can still self-grade.`
        : 'Speech engine not on this phone yet. Connect once and tap Download under Offline speech grading on the Learn tab.',
    }[engine.status],
  )
</script>

<h1>Speech lab</h1>
<p class="muted small">Works like a lesson: tap the mic, speak, and grading starts when you stop talking.</p>

{#if lastCrash}
  <p class="banner">
    The last run crashed during: <strong>{lastCrash.stage}</strong>.
    {#if engine.model === 'tiny'}Switched to the smaller model. <button class="link" onclick={resetEngineChoice}>Try base again</button>{/if}
  </p>
{/if}

<p class="status small" class:ok={engine.status === 'ready'} class:warn={engine.status === 'loading'} class:bad={engine.status === 'failed'}>
  {statusText}
</p>

<section class="card">
  <label class="small muted" for="lang">Language</label>
  <select id="lang" value={langCode} onchange={(e) => changeLang((e.target as HTMLSelectElement).value)}>
    {#each LANGUAGES as l (l.code)}<option value={l.code}>{l.flag} {l.name}</option>{/each}
  </select>
  <label class="small muted" for="expected">Say this (or edit it)</label>
  <input id="expected" type="text" bind:value={expected} />
</section>

<button class="mic" class:live={phase === 'recording'} onclick={speakAndGrade} disabled={phase === 'grading'}>
  {phase === 'recording' ? '● Listening… (tap to stop)' : phase === 'grading' ? 'Checking…' : '🎙️ Tap and speak'}
</button>
{#if audioUrl && phase === 'idle'}
  <audio src={audioUrl} controls class="playback"></audio>
{/if}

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

<h2>Compare</h2>
<section class="card">
  <button class="block" onclick={runWebSpeech} disabled={busyWebSpeech || phase !== 'idle' || !webSpeechAvailable()}>
    {busyWebSpeech ? 'Listening… speak now' : 'Web Speech API (online, speak live)'}
  </button>
</section>

<h2>Voices (text-to-speech fallback)</h2>
<section class="card">
  {#if voices.length}
    <ul class="voices">
      {#each voices as v (v.voiceURI)}
        <li><button onclick={() => speak(v)}>▶ {v.name} <span class="muted small">{v.lang}</span></button></li>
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
  .status {
    margin: 0 0 12px;
  }
  .mic {
    width: 100%;
    min-height: 96px;
    font-size: 22px;
    border-radius: 24px;
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    margin-bottom: 12px;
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
    margin-bottom: 12px;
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
  .clear {
    margin-top: 8px;
  }
  button.link {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
  }
</style>
