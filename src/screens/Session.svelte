<script lang="ts">
  // Runs one lesson session for a unit: plans the tasks (due reviews + the unit's items, from the learner's
  // ratings), shows them one by one, records every answer (ratings, support ladder, FSRS), and ends with a
  // summary. Missed tasks come back a few tasks later; a controller keeps success near 80–85%.
  // Speaking: one mic grant per session; the speech engine builds in the background from the first task
  // and is released (with the mic) when the session ends or speaking is switched off.
  import { onDestroy, onMount } from 'svelte'
  import { app, refresh, ui } from '../lib/app-state.svelte'
  import { MicSession } from '../lib/audio/mic'
  import { CEFR_DIFFICULTY, cefrOf } from '../lib/adaptive/rating'
  import { recordAttempt, recorded } from '../lib/adaptive/record'
  import { type Rating, type Skill, db } from '../lib/db'
  import { type Dict, addPackWords, loadDict, releaseDict } from '../lib/dict'
  import { getLanguage } from '../lib/languages'
  import { type Exercise, isSpeaking } from '../lib/lesson/exercises'
  import { findMinimalPairs } from '../lib/lesson/pairs'
  import { finishSession, setPlaybackRate } from '../lib/lesson/progress'
  import { seeded } from '../lib/lesson/rng'
  import { SessionQueue, planReserve, planSession, sessionSize } from '../lib/lesson/session'
  import { type AudioRef, type Pack, loadPack, playAudio, playToEnd, playUrl, stopAudio } from '../lib/pack'
  import { release, warmUp } from '../lib/speech/engine.svelte'
  import { listen, needsEngine } from '../lib/speech/listen'
  import ChoiceTask from './exercises/ChoiceTask.svelte'
  import ReadText from './exercises/ReadText.svelte'
  import SpeakTask, { type SpeakMeta } from './exercises/SpeakTask.svelte'
  import TypeRecall from './exercises/TypeRecall.svelte'
  import WordBank from './exercises/WordBank.svelte'

  let { lang, version, unitId, onExit }: { lang: string; version: string; unitId: string; onExit: () => void } = $props()

  const RATES = [0.75, 0.9, 1, 1.15, 1.3]
  const config = $derived(getLanguage(lang)!)
  const choice = app.settings?.engine ?? 'auto'
  const mic = new MicSession()

  let queue = $state.raw<SessionQueue | null>(null)
  let tick = $state(0) // bumped after each answer: the queue is a plain object
  let dict = $state.raw<Dict | null>(null)
  let unitTitle = $state('')
  let difficultyOf: (itemId: string) => number = () => 1000
  let before = $state.raw<Record<Skill, Rating> | null>(null) // ratings at the start, for the summary
  let after = $state<Record<Skill, Rating> | null>(null)
  let adjusted = $state<'up' | 'down' | null>(null)
  let error = $state('')
  let finished = $state(false)
  let answered = 0
  let support = 0 // slow replays, hints, revealed text and word look-ups on the current task
  let shownAt = performance.now()

  const current = $derived.by(() => {
    void tick
    return queue?.current
  })
  const progress = $derived.by(() => {
    void tick
    return queue ? queue.pos / queue.items.length : 0
  })
  const rate = $derived(app.profiles.find((p) => p.lang === lang)?.prefs.playbackRate ?? 1)
  // Support ladder level of the current task: 1+ plays audio at 0.8×.
  const assist = $derived(current?.assist ?? 0)
  const speed = $derived(assist >= 1 ? rate * 0.8 : rate)

  onMount(async () => {
    ui.immersive = true
    try {
      const pack = await loadPack(lang, version)
      const unit = pack.units.find((u) => u.id === unitId)
      if (!unit) throw new Error('Unit not found in this pack.')
      unitTitle = unit.title
      difficultyOf = difficulties(pack, unit.cefr)
      const words = [...pack.items.values()].filter((i) => i.kind === 'word')
      const minimalPairs = findMinimalPairs(words, getLanguage(lang)?.soundAlike)
      const rng = seeded(Date.now())
      const [profile, states] = await Promise.all([db.profiles.get(lang), db.itemStates.where('lang').equals(lang).toArray()])
      before = profile?.abilities ?? null
      const learner = profile && { abilities: profile.abilities, states: new Map(states.map((s) => [`${s.itemId}|${s.skill}`, s])), now: new Date() }
      const ctx = { pack, unit, rng, minimalPairs, learner }
      const plan = planSession(ctx, sessionSize(app.settings?.dailyMinutes ?? 15))
      queue = new SessionQueue(plan, rng, planReserve(ctx, plan))
      if (needsEngine(choice) && plan.some(isSpeaking)) warmUp() // GPU build runs while the first tasks are done
      shownAt = performance.now()
      loadDict(lang, version).then(
        (d) => {
          addPackWords(d, pack.items.values())
          dict = d
        },
        () => {},
      ) // tap-to-translate works once this arrives
    } catch (e) {
      error = (e as Error).message
    }
  })

  // Hand the mic back when the app is hidden (removes the iOS mic indicator); re-acquired on next tap.
  const onVisibility = () => document.hidden && mic.close()
  document.addEventListener('visibilitychange', onVisibility)

  onDestroy(() => {
    ui.immersive = false
    document.removeEventListener('visibilitychange', onVisibility)
    stopAudio()
    releaseDict()
    mic.close()
    release()
  })

  const hear = (onRecorded: () => void) => listen(mic, config, choice, onRecorded)

  function noSpeaking() {
    if (!queue || !confirm('Skip the speaking tasks for the rest of this session?')) return
    queue.dropSpeaking()
    mic.close()
    release() // free the engine's memory: no more speaking this session
    tick++
  }

  function skip() {
    if (!queue) return
    queue.skip()
    tick++
    support = 0
    shownAt = performance.now()
    scrollTo(0, 0)
    if (queue.done) end()
  }

  /** Starting rating for an item without one: its pack difficulty, or its level's (texts, dialogue turns). */
  function difficulties(pack: Pack, unitCefr: string) {
    return (id: string) => pack.items.get(id)?.difficulty ?? CEFR_DIFFICULTY[pack.texts.get(id)?.cefr ?? unitCefr] ?? 1000
  }

  function play(a: AudioRef, slow = false) {
    if (slow) support++
    playAudio(lang, version, a, slow ? Math.max(0.5, speed * 0.75) : speed).catch(() => {
      /* autoplay blocked: the Play button is right there */
    })
  }

  async function cycleRate() {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1
    await setPlaybackRate(db, lang, next)
    await refresh()
  }

  function onanswer(ex: Exercise, outcome: number, meta?: SpeakMeta) {
    answered++
    recordAttempt(db, {
      lang,
      difficulty: difficultyOf(ex.itemId),
      assist: ex.assist ?? 0,
      itemId: ex.itemId,
      exercise: ex.type,
      skill: ex.skill,
      outcome,
      selfGraded: meta?.selfGraded ?? false,
      ...(meta && { engine: meta.engine, transcript: meta.transcript }),
      latencyMs: Math.round(performance.now() - shownAt),
      supportUsed: support,
    }).catch(() => {})
  }

  async function onnext(outcome: number) {
    if (!queue) return
    queue.answer(outcome)
    adjusted = queue.adjusted
    tick++
    support = 0
    shownAt = performance.now()
    scrollTo(0, 0)
    if (queue.done) await end()
  }

  async function end() {
    stopAudio()
    if (answered && !finished) {
      finished = true
      await recorded()
      await finishSession(db, lang, unitId)
      await refresh()
      after = app.profiles.find((p) => p.lang === lang)?.abilities ?? null
    }
    finished = true
  }

  async function quit() {
    if (answered && !finished && !confirm('End this session? Your answers so far are saved.')) return
    if (answered && !finished) await end()
    onExit()
  }

  // The outcome a task reported, so Continue can pass it to the queue.
  let lastOutcome = 0
  const answer = (ex: Exercise) => (outcome: number, meta?: SpeakMeta) => {
    lastOutcome = outcome
    onanswer(ex, outcome, meta)
  }
  const next = () => onnext(lastOutcome)
  const onsupport = () => support++

  const summary = $derived.by(() => {
    void tick
    return finished && queue ? queue.summary() : null
  })

  const ASSIST = ['', 'slower audio', 'slower audio and a hint', 'slower audio and the text']
  const SKILL_LABEL: Record<string, string> = { speaking: 'Speaking', listening: 'Listening', reading: 'Reading', vocab: 'Recall' }

  function describe(ex: Exercise): string {
    switch (ex.type) {
      case 'type-recall':
        return `${ex.answers[0]} — ${ex.prompt}`
      case 'choose-response':
        return `${ex.npc.text} → ${ex.options[ex.answer]}`
      case 'minimal-pair-hear':
        return `${ex.options[ex.answer]} (not ${ex.options[1 - ex.answer]})`
      case 'read-passage':
      case 'read-realworld':
        return ex.text.title
      case 'pick-words-heard':
      case 'repeat':
      case 'shadow':
        return `${ex.text} — ${ex.translation}`
      case 'answer-aloud':
        return `${ex.text} — ${ex.prompt}`
      case 'minimal-pair-say':
        return `Say “${ex.target}” (not ${ex.other})`
      case 'roleplay-turn':
        return `${ex.npc.text} → ${ex.responses[0].accepted[0]}`
      default:
        return `${ex.text} — ${ex.options[ex.answer]}`
    }
  }
</script>

<header class="bar">
  <button class="x" onclick={quit} aria-label="End session">✕</button>
  <div class="track" aria-hidden="true"><div class="fill" style:width={`${(finished ? 1 : progress) * 100}%`}></div></div>
  <button class="speed" onclick={cycleRate} aria-label="Playback speed">{rate}×</button>
</header>

{#if error}
  <p class="bad">{error}</p>
  <button onclick={onExit}>Back</button>
{:else if !queue}
  <p class="muted">Preparing your session…</p>
{:else if summary}
  <h1>¡Listo!</h1>
  <p class="muted">{unitTitle}</p>
  <section class="card">
    <p class="big">{summary.correct} / {summary.tasks} right first time</p>
    <dl class="kv">
      {#each Object.entries(summary.bySkill) as [skill, s] (skill)}
        <dt>{SKILL_LABEL[skill] ?? skill}</dt>
        <dd>{Math.round((s.score / s.n) * 100)}% · {s.n} tasks</dd>
      {/each}
    </dl>
  </section>
  {#if before && after}
    <h2>Your ratings</h2>
    <section class="card">
      <dl class="kv">
        {#each Object.keys(summary.bySkill) as skill (skill)}
          {@const s = skill as Skill}
          {@const delta = Math.round(after[s].r - before[s].r)}
          <dt>{SKILL_LABEL[s] ?? s}</dt>
          <dd>
            {Math.round(after[s].r)} · {cefrOf(after[s].r)}
            <span class={delta > 0 ? 'ok' : delta < 0 ? 'bad' : 'muted'}>({delta >= 0 ? '+' : ''}{delta})</span>
          </dd>
        {/each}
      </dl>
    </section>
  {/if}
  {#if summary.missed.length}
    <h2>To review</h2>
    <ul class="missed small">
      {#each summary.missed as ex (ex.key)}<li>{describe(ex)}</li>{/each}
    </ul>
  {/if}
  <button class="primary block" onclick={onExit}>Done</button>
{:else if current}
  {#key current.key}
    {#if isSpeaking(current)}
      <SpeakTask
        ex={current}
        langName={config.name}
        {dict}
        cfg={config.speech ?? {}}
        stripAccents={config.normalization.stripAccentsForGrading}
        {play}
        {assist}
        playToEnd={(a) => playToEnd(lang, version, a, speed)}
        playUrl={(u) => playUrl(u).catch(() => {})}
        {hear}
        {onsupport}
        onanswer={answer(current)}
        onnext={next}
        onskip={skip}
      />
      <button class="link quiet" onclick={noSpeaking}>Can't speak now</button>
    {:else if current.type === 'pick-words-heard'}
      <WordBank ex={current} {dict} {play} {onsupport} onanswer={answer(current)} onnext={next} />
    {:else if current.type === 'type-recall'}
      <TypeRecall ex={current} {lang} {assist} {play} {onsupport} onanswer={answer(current)} onnext={next} />
    {:else if current.type === 'read-passage' || current.type === 'read-realworld'}
      <ReadText ex={current} {dict} {play} {onsupport} onanswer={answer(current)} onnext={next} />
    {:else if 'options' in current}
      <ChoiceTask ex={current} {dict} {assist} {play} {onsupport} onanswer={answer(current)} onnext={next} />
    {/if}
    {#if current.key.endsWith(':again')}<p class="small muted again">Again — you missed this one earlier.</p>
    {:else if adjusted}<p class="small muted again">{adjusted === 'up' ? 'On a roll: here’s a harder one at real speed.' : 'Easing off a little.'}</p>
    {:else if current.review}<p class="small muted again">Review</p>{/if}
    {#if assist}<p class="small muted">Extra help on this one: {ASSIST[assist]}</p>{/if}
  {/key}
{/if}

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }
  .x,
  .speed {
    min-height: 44px;
    padding: 0 12px;
    background: none;
  }
  .speed {
    min-width: 64px;
    font-variant-numeric: tabular-nums;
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
  .big {
    font-size: 22px;
    font-weight: 700;
  }
  .missed {
    padding-left: 18px;
    display: grid;
    gap: 6px;
    margin-bottom: 16px;
  }
  .again {
    margin-top: 12px;
  }
  .quiet {
    color: var(--muted);
    font-weight: 500;
  }
</style>
