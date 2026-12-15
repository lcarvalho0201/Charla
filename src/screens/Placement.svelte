<script lang="ts">
  // Placement test (SPEC §5.1): about 5 minutes, 12 adaptive listening questions then 4 sentences to
  // repeat aloud. Seeds the skill ratings and marks units below your level as skippable.
  import { onDestroy, onMount } from 'svelte'
  import { app, refresh, ui } from '../lib/app-state.svelte'
  import { MicSession } from '../lib/audio/mic'
  import { db } from '../lib/db'
  import { Placement, type PlacementResult } from '../lib/adaptive/placement'
  import { applyPlacement } from '../lib/adaptive/record'
  import { getLanguage } from '../lib/languages'
  import { type Exercise, listenComprehension, repeatAloud } from '../lib/lesson/exercises'
  import { seeded } from '../lib/lesson/rng'
  import { type AudioRef, type Pack, loadPack, playAudio, playToEnd, playUrl, stopAudio } from '../lib/pack'
  import { release, warmUp } from '../lib/speech/engine.svelte'
  import { listen, needsEngine } from '../lib/speech/listen'
  import ChoiceTask from './exercises/ChoiceTask.svelte'
  import SpeakTask, { type SpeakMeta } from './exercises/SpeakTask.svelte'

  let { lang, version, onExit }: { lang: string; version: string; onExit: () => void } = $props()

  const config = $derived(getLanguage(lang)!)
  const choice = app.settings?.engine ?? 'auto'
  const rate = $derived(app.profiles.find((p) => p.lang === lang)?.prefs.playbackRate ?? 1)
  const mic = new MicSession()
  const rng = seeded(Date.now())

  let pack: Pack | null = null
  let test = $state.raw<Placement | null>(null)
  let phase = $state<'intro' | 'test' | 'done'>('intro')
  let current = $state.raw<Exercise | null>(null)
  let step = $state(0)
  let result = $state<PlacementResult | null>(null)
  let skippable = $state(0)
  let error = $state('')
  let shownAt = 0

  onMount(async () => {
    ui.immersive = true
    try {
      pack = await loadPack(lang, version)
      // native clips of everyday length, from every level
      const pool = [...pack.items.values()].filter(
        (i) => (i.kind === 'sentence' || i.kind === 'chunk') && i.audio?.some((a) => a.origin === 'native') && i.text.split(/\s+/).length <= 14,
      )
      test = new Placement(pool, rng)
    } catch (e) {
      error = (e as Error).message
    }
  })

  const onVisibility = () => document.hidden && mic.close()
  document.addEventListener('visibilitychange', onVisibility)
  onDestroy(() => {
    ui.immersive = false
    document.removeEventListener('visibilitychange', onVisibility)
    stopAudio()
    mic.close()
    release()
  })

  function start() {
    if (needsEngine(choice)) warmUp() // ready by the speaking part
    phase = 'test'
    nextQuestion()
  }

  function nextQuestion() {
    scrollTo(0, 0)
    while (test && pack) {
      const q = test.next()
      if (!q) return finish()
      const ctx = { pack, unit: pack.units[0], rng, minimalPairs: [] }
      const ex = q.skill === 'listening' ? listenComprehension(ctx, q.item) : repeatAloud(ctx, q.item, 'repeat')
      if (!ex) {
        test.skip()
        continue
      }
      current = ex
      step = test.step
      shownAt = performance.now()
      return
    }
  }

  let lastOutcome = 0
  function onanswer(outcome: number, meta?: SpeakMeta) {
    lastOutcome = outcome
    if (!current) return
    db.attempts
      .add({
        ts: new Date().toISOString(),
        lang,
        itemId: current.itemId,
        exercise: `placement:${current.type}`,
        skill: current.skill,
        outcome,
        selfGraded: meta?.selfGraded ?? false,
        ...(meta && { engine: meta.engine, transcript: meta.transcript }),
        latencyMs: Math.round(performance.now() - shownAt),
        supportUsed: 0,
      })
      .catch(() => {})
  }

  function onnext() {
    test?.answer(lastOutcome)
    nextQuestion()
  }

  function onskip() {
    test?.skip()
    nextQuestion()
  }

  async function finish() {
    current = null
    stopAudio()
    mic.close()
    release()
    if (!test || !pack) return
    const r = test.result() // plain object: a $state proxy can't be stored in IndexedDB
    try {
      skippable = await applyPlacement(db, lang, r, pack)
      await refresh()
      result = r
      phase = 'done'
    } catch (e) {
      error = `Couldn't save the result: ${(e as Error).message}`
    }
  }

  async function skipTest() {
    const p = await db.profiles.get(lang)
    if (p) await db.profiles.put({ ...p, placementDone: true })
    await refresh()
    onExit()
  }

  function play(a: AudioRef, slow = false) {
    playAudio(lang, version, a, slow ? Math.max(0.5, rate * 0.75) : rate).catch(() => {})
  }

  const LABEL: Record<string, string> = { listening: 'Listening', speaking: 'Speaking', reading: 'Reading', vocab: 'Recall' }
</script>

<header class="bar">
  <button class="x" onclick={onExit} aria-label="Close">✕</button>
  <div class="track" aria-hidden="true">
    <div class="fill" style:width={`${(phase === 'done' ? 1 : step / Placement.total) * 100}%`}></div>
  </div>
</header>

{#if error}
  <p class="bad">{error}</p>
{:else if phase === 'intro'}
  <h1>Placement test</h1>
  <p>
    About 5 minutes: {12} short clips to understand, then 4 sentences to repeat out loud. Questions get harder
    or easier as you go, so expect some you can't answer.
  </p>
  <p class="muted small">
    It sets your starting level for {config.name}. Units below it are marked skippable and their phrases move
    into your reviews. You can retake it from Progress.
  </p>
  <button class="primary block" onclick={start} disabled={!test}>Start</button>
  <button class="block" onclick={skipTest}>Skip: start from the first unit</button>
{:else if phase === 'test' && current}
  {#key current.key}
    {#if current.skill === 'speaking' && current.type === 'repeat'}
      <SpeakTask
        ex={current}
        langName={config.name}
        dict={null}
        cfg={config.speech ?? {}}
        stripAccents={config.normalization.stripAccentsForGrading}
        {play}
        playToEnd={(a) => playToEnd(lang, version, a, rate)}
        playUrl={(u) => playUrl(u).catch(() => {})}
        hear={(onRecorded) => listen(mic, config, choice, onRecorded)}
        onsupport={() => {}}
        {onanswer}
        {onnext}
        {onskip}
      />
    {:else if current.type === 'listen-comprehension'}
      <ChoiceTask ex={current} dict={null} peekable={false} {play} onsupport={() => {}} {onanswer} {onnext} />
    {/if}
  {/key}
{:else if phase === 'done' && result}
  <h1>Your level: {result.level}</h1>
  <section class="card">
    <dl class="kv">
      {#each Object.entries(result.levels) as [skill, level] (skill)}
        <dt>{LABEL[skill] ?? skill}</dt>
        <dd>{level} · {Math.round(result.abilities[skill as keyof typeof result.abilities]!.r)}</dd>
      {/each}
    </dl>
  </section>
  <p class="small muted">
    {#if skippable}{skippable} unit{skippable === 1 ? ' is' : 's are'} marked skippable; their phrases will come up as reviews.
    {:else}Start from the first unit; lessons adapt as you go.{/if}
    Reading and recall start from your listening result and adjust with practice.
  </p>
  <button class="primary block" onclick={onExit}>Done</button>
{:else}
  <p class="muted">Preparing…</p>
{/if}

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }
  .x {
    min-height: 44px;
    padding: 0 12px;
    background: none;
  }
  .track {
    flex: 1;
    height: 8px;
    border-radius: 4px;
    background: var(--surface-2);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.25s;
  }
  .block + .block {
    margin-top: 8px;
  }
</style>
