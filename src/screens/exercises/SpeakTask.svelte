<script lang="ts">
  // Speaking tasks: repeat, shadow, answer aloud, say one word of a minimal pair, and a role-play turn.
  // Flow: speak → auto-stop on silence → transcribe → word-level feedback. If nothing intelligible was
  // heard: retry / self-grade / skip (never an automatic fail). If no engine is available: self-grade.
  import Clip from '../../components/Clip.svelte'
  import MicButton from '../../components/MicButton.svelte'
  import Next from '../../components/Next.svelte'
  import TapText from '../../components/TapText.svelte'
  import WordDiff from '../../components/WordDiff.svelte'
  import type { Dict } from '../../lib/dict'
  import { type SpeakingExercise, firstLetters } from '../../lib/lesson/exercises'
  import type { SpeechConfig } from '../../lib/languages'
  import type { AudioRef } from '../../lib/pack'
  import { type SpeechGrade, gradeMinimalPair, gradeSpeech } from '../../lib/speech/grade'
  import type { Heard, Listening } from '../../lib/speech/listen'

  export interface SpeakMeta {
    selfGraded: boolean
    engine: 'whisper-base' | 'whisper-tiny' | 'webspeech' | 'self'
    transcript?: string
  }

  let {
    ex,
    langName,
    assist = 0,
    dict,
    cfg,
    stripAccents,
    play,
    playToEnd,
    playUrl,
    hear,
    onsupport,
    onanswer,
    onnext,
    onskip,
  }: {
    ex: SpeakingExercise
    langName: string
    assist?: number
    dict: Dict | null
    cfg: SpeechConfig
    stripAccents: boolean
    play: (a: AudioRef, slow?: boolean) => void
    playToEnd: (a: AudioRef) => Promise<void>
    playUrl: (url: string) => void
    hear: (onRecorded: () => void) => Listening
    onsupport: () => void
    onanswer: (outcome: number, meta: SpeakMeta) => void
    onnext: () => void
    onskip: () => void
  } = $props()

  type Phase = 'ready' | 'listening' | 'grading' | 'result' | 'nohear' | 'selfgrade'
  let phase = $state<Phase>('ready')
  let grade = $state<(SpeechGrade & { intent?: string }) | null>(null)
  let heard = $state<Heard | null>(null)
  let best = $state(0)
  let tries = 0
  let recUrl = $state<string | null>(null)
  let peek = $state(false)
  let asked = $state(false)
  let micError = $state('')
  let active: Listening | null = null

  const audio = $derived('audio' in ex ? ex.audio : ex.type === 'roleplay-turn' ? ex.npc.audio : undefined)
  const answerText = $derived(
    ex.type === 'minimal-pair-say' ? ex.target : ex.type === 'roleplay-turn' ? (grade?.best ?? ex.responses[0].accepted[0]) : ex.text,
  )
  const done = $derived(phase === 'result' || phase === 'nohear' || phase === 'selfgrade')
  // Support ladder: 2 = first-letter hint up front, 3 = text and translation shown.
  const shown = $derived(peek || done || assist >= 3)
  const hint = $derived(
    (asked || assist >= 2) && (ex.type === 'answer-aloud' || ex.type === 'repeat') ? firstLetters(ex.text) : '',
  )

  $effect(() => () => {
    active?.stop()
    if (recUrl) URL.revokeObjectURL(recUrl)
  })

  function gradeOf(text: string, engine: Heard['engine']): SpeechGrade & { intent?: string } {
    const opts = { cfg, stripAccents, engine: engine ?? undefined }
    if (ex.type === 'minimal-pair-say') return gradeMinimalPair(text, ex.target, ex.other, cfg)
    if (ex.type === 'roleplay-turn') {
      let top: SpeechGrade & { intent?: string } = { verdict: 'fail', score: -1, best: '', words: [] }
      for (const r of ex.responses) {
        const g = gradeSpeech(text, r.accepted, { ...opts, keywords: r.keywords })
        if (g.verdict === 'empty') return g
        if (g.score > top.score) top = { ...g, intent: r.intent }
      }
      return top
    }
    return gradeSpeech(text, ex.accepted, opts)
  }

  async function speak() {
    if (phase === 'listening') return active?.stop()
    if (phase === 'grading') return
    micError = ''
    phase = 'listening'
    active = hear(() => (phase = 'grading'))
    let h: Heard
    try {
      h = await active.result
    } catch (e) {
      micError = `Microphone unavailable: ${(e as Error).message}`
      phase = 'ready'
      return
    } finally {
      active = null
    }
    heard = h
    if (recUrl) URL.revokeObjectURL(recUrl)
    recUrl = h.recording ? URL.createObjectURL(h.recording) : null
    if (h.transcript === null) {
      phase = 'selfgrade'
      return
    }
    const g = h.heardSpeech ? gradeOf(h.transcript, h.engine) : null
    if (!g || g.verdict === 'empty') {
      phase = 'nohear'
      return
    }
    if (++tries > 1) onsupport()
    grade = g
    best = Math.max(best, g.score)
    phase = 'result'
  }

  async function shadow() {
    if (!audio) return
    await playToEnd(audio).catch(() => {})
    speak()
  }

  function finish(outcome: number, selfGraded: boolean) {
    onanswer(outcome, {
      selfGraded,
      engine: selfGraded ? 'self' : (heard?.engine ?? 'self'),
      transcript: heard?.transcript ?? undefined,
    })
    onnext()
  }

  function showHint() {
    asked = true
    onsupport()
  }

  function reveal() {
    peek = true
    onsupport()
  }

  const kicker = $derived(
    {
      repeat: 'Listen, then say it',
      shadow: 'Shadow: play it, then speak right after',
      'answer-aloud': `Say it in ${langName}`,
      'minimal-pair-say': 'Say this word',
      'roleplay-turn': `Role-play · ${ex.type === 'roleplay-turn' ? ex.title : ''}`,
    }[ex.type],
  )
</script>

<p class="kicker">{kicker}</p>

{#if ex.type === 'repeat'}
  <Clip audio={ex.audio} {play} autoplay />
  {#if shown}
    <p class="target"><TapText text={ex.text} {dict} {onsupport} /></p>
    <p class="muted small">{ex.translation}</p>
  {:else}
    {#if hint}<p class="hint">{hint}</p>{/if}
    <button class="link" onclick={reveal}>Show text</button>
  {/if}
{:else if ex.type === 'shadow'}
  <p class="target"><TapText text={ex.text} {dict} {onsupport} /></p>
  <p class="muted small">{ex.translation}</p>
  {#if !done}<button class="primary block" onclick={shadow} disabled={phase !== 'ready'}>▶ Play, then speak</button>{/if}
  {#if done}<Clip audio={ex.audio} {play} />{/if}
{:else if ex.type === 'answer-aloud'}
  <p class="target">{ex.prompt}</p>
  {#if done}
    <p class="target"><TapText text={ex.text} {dict} {onsupport} /></p>
    {#if ex.audio}<Clip audio={ex.audio} {play} />{/if}
  {:else if hint}
    <p class="hint">{hint}</p>
  {:else}
    <button class="link" onclick={showHint}>Hint</button>
  {/if}
{:else if ex.type === 'minimal-pair-say'}
  <p class="word">{ex.target}</p>
  <p class="muted small">{ex.gloss} · not “{ex.other}”</p>
  {#if ex.audio}<button class="link" onclick={() => { onsupport(); play(ex.audio!) }}>▶ Hear it</button>{/if}
{:else if ex.type === 'roleplay-turn'}
  {#if ex.npc.audio}<Clip audio={ex.npc.audio} {play} autoplay />{/if}
  {#if shown}
    <p class="target"><TapText text={ex.npc.text} {dict} {onsupport} /></p>
    <p class="muted small">{ex.npc.translation}</p>
  {:else}
    <button class="link" onclick={reveal}>Show text</button>
  {/if}
  <p class="small"><strong>You could:</strong> {ex.responses.map((r) => r.intent.toLowerCase()).join(' · ')}</p>
{/if}

{#if micError}<p class="bad small">{micError}</p>{/if}

{#if phase === 'ready' || phase === 'listening' || phase === 'grading'}
  <MicButton state={phase === 'ready' ? 'idle' : phase} onclick={speak} />
  <div class="row quiet">
    <button onclick={onskip}>Skip</button>
  </div>
{:else if phase === 'result' && grade}
  <section class="card result">
    {#if grade.intent}<p class="small muted">Matches: {grade.intent}</p>{/if}
    <WordDiff words={grade.words} />
    <p class="small muted">Heard: “{heard?.transcript}”</p>
    <div class="row">
      {#if recUrl}<button onclick={() => playUrl(recUrl!)}>▶ Me</button>{/if}
      {#if audio}<button onclick={() => play(audio!)}>▶ Original</button>{/if}
      <button onclick={speak}>↻ Again</button>
    </div>
    {#if grade.verdict !== 'pass'}
      <button class="link" onclick={() => finish(1, true)}>I said it right — count it</button>
    {/if}
  </section>
  <Next outcome={best} note={grade.verdict === 'pass' ? undefined : `Target: ${answerText}`} onnext={() => finish(best, false)} />
{:else if phase === 'nohear'}
  <section class="card">
    <p><strong>Didn't catch that.</strong> Speak a little louder or closer, or grade yourself.</p>
    {#if recUrl}<button onclick={() => playUrl(recUrl!)}>▶ Me</button>{/if}
    <div class="row actions">
      <button class="primary" onclick={() => { phase = 'ready'; speak() }}>↻ Try again</button>
      <button onclick={() => (phase = 'selfgrade')}>Self-grade</button>
      <button onclick={onskip}>Skip</button>
    </div>
  </section>
{:else if phase === 'selfgrade'}
  <section class="card">
    <p><strong>How did it go?</strong> {heard?.transcript === null ? 'Speech checking is unavailable right now.' : ''}</p>
    <p class="target">{answerText}</p>
    <div class="row">
      {#if recUrl}<button onclick={() => playUrl(recUrl!)}>▶ Me</button>{/if}
      {#if audio}<button onclick={() => play(audio!)}>▶ Original</button>{/if}
    </div>
    <div class="row actions">
      <button class="primary" onclick={() => finish(1, true)}>Said it right</button>
      <button onclick={() => finish(0.7, true)}>Mostly</button>
      <button onclick={() => finish(0.3, true)}>Not yet</button>
    </div>
    <button class="link" onclick={onskip}>Skip</button>
  </section>
{/if}

<style>
  .word {
    font-size: 40px;
    font-weight: 700;
    text-align: center;
    margin: 16px 0 4px;
  }
  .word + p {
    text-align: center;
  }
  .hint {
    font-size: 22px;
    letter-spacing: 0.08em;
    color: var(--muted);
  }
  .quiet button {
    background: none;
    border: 0;
    color: var(--muted);
    min-height: 44px;
  }
  .actions {
    margin-top: 12px;
  }
  .result .row {
    margin-bottom: 4px;
  }
</style>
