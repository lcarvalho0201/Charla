<script lang="ts">
  // A unit's branching conversation, spoken end to end. The other person's line plays (text hidden unless
  // shown); you answer in your own words; your answer is graded against every reply the node accepts
  // (phrasings + keyword groups) and the conversation follows the reply you gave. Misses get a
  // "¿Perdón?"-style fallback; after two, you can pick the reply instead. No engine → pick what you said.
  import { onDestroy, onMount } from 'svelte'
  import { app, refresh, ui } from '../lib/app-state.svelte'
  import { MicSession } from '../lib/audio/mic'
  import MicButton from '../components/MicButton.svelte'
  import TapText from '../components/TapText.svelte'
  import WordDiff from '../components/WordDiff.svelte'
  import { db } from '../lib/db'
  import { type Dict, addPackWords, loadDict, releaseDict } from '../lib/dict'
  import { getLanguage } from '../lib/languages'
  import { CEFR_DIFFICULTY } from '../lib/adaptive/rating'
  import { recordAttempt, recorded } from '../lib/adaptive/record'
  import { finishSession } from '../lib/lesson/progress'
  import { type Dialogue, type DialogueNode, type Line, loadPack, playAudio, playUrl, stopAudio } from '../lib/pack'
  import { release, warmUp } from '../lib/speech/engine.svelte'
  import { type SpeechGrade, gradeSpeech } from '../lib/speech/grade'
  import { type Heard, type Listening, listen, needsEngine } from '../lib/speech/listen'

  let { lang, version, unitId, onExit }: { lang: string; version: string; unitId: string; onExit: () => void } = $props()

  type Response = DialogueNode['responses'][number]
  interface Turn {
    who: 'npc' | 'you'
    text: string
    translation?: string
    line?: Line
    note?: string
  }

  const config = $derived(getLanguage(lang)!)
  const choice = app.settings?.engine ?? 'auto'
  const mic = new MicSession()
  const rate = $derived(app.profiles.find((p) => p.lang === lang)?.prefs.playbackRate ?? 1)

  let dialogue = $state.raw<Dialogue | null>(null)
  let nodeId = $state('')
  let turns = $state<Turn[]>([])
  let phase = $state<'ready' | 'listening' | 'grading' | 'missed' | 'nohear' | 'selfgrade' | 'end'>('ready')
  let showText = $state(false)
  let examples = $state(false)
  let miss = $state<(SpeechGrade & { response: Response }) | null>(null)
  let misses = $state(0)
  let heard = $state<Heard | null>(null)
  let recUrl = $state<string | null>(null)
  let dict = $state.raw<Dict | null>(null)
  let error = $state('')
  let answered = 0
  let difficulty = 1000 // the unit's level: starting rating for each turn
  let active: Listening | null = null
  let shownAt = performance.now()

  const node = $derived(dialogue?.nodes[nodeId])
  // Only worth saying when it's a real role ("Customer"), not just "You".
  const learnerRole = $derived(dialogue && !/^you$/i.test(dialogue.roles.learner) ? dialogue.roles.learner : '')

  onMount(async () => {
    ui.immersive = true
    if (needsEngine(choice)) warmUp()
    try {
      const pack = await loadPack(lang, version)
      const unit = pack.units.find((u) => u.id === unitId)
      dialogue = (unit && pack.dialogues.get(unit.dialogueId)) ?? null
      difficulty = CEFR_DIFFICULTY[unit?.cefr ?? ''] ?? 1000
      if (!dialogue) throw new Error('This unit has no role-play.')
      enter(dialogue.start)
      loadDict(lang, version).then((d) => {
        addPackWords(d, pack.items.values())
        dict = d
      }, () => {})
    } catch (e) {
      error = (e as Error).message
    }
  })

  const onVisibility = () => document.hidden && mic.close()
  document.addEventListener('visibilitychange', onVisibility)

  onDestroy(() => {
    ui.immersive = false
    document.removeEventListener('visibilitychange', onVisibility)
    active?.stop()
    stopAudio()
    releaseDict()
    mic.close()
    release()
    if (recUrl) URL.revokeObjectURL(recUrl)
  })

  function say(line: Line) {
    turns = [...turns, { who: 'npc', text: line.text, translation: line.translation, line }]
    if (line.audio) playAudio(lang, version, line.audio, rate).catch(() => {})
  }

  function enter(id: string) {
    nodeId = id
    misses = 0
    miss = null
    examples = false
    phase = 'ready'
    shownAt = performance.now()
    say(dialogue!.nodes[id].npc)
  }

  function log(outcome: number, selfGraded: boolean) {
    answered++
    recordAttempt(db, {
      lang,
      difficulty,
      assist: 0,
      itemId: `${dialogue!.id}:${nodeId}`,
      exercise: 'roleplay-turn',
      skill: 'speaking',
      outcome,
      selfGraded,
      engine: selfGraded ? 'self' : (heard?.engine ?? 'self'),
      transcript: heard?.transcript ?? undefined,
      latencyMs: Math.round(performance.now() - shownAt),
      supportUsed: (showText ? 1 : 0) + (examples ? 1 : 0) + misses,
    }).catch(() => {})
  }

  async function advance(r: Response, youText: string, note?: string) {
    turns = [...turns, { who: 'you', text: youText, note }]
    if (r.next) return enter(r.next)
    phase = 'end'
    if (answered) {
      await recorded()
      await finishSession(db, lang)
      await refresh()
    }
  }

  async function speak() {
    if (phase === 'listening') return active?.stop()
    if (!node || phase === 'grading') return
    phase = 'listening'
    active = listen(mic, config, choice, () => (phase = 'grading'))
    let h: Heard
    try {
      h = await active.result
    } catch (e) {
      error = `Microphone unavailable: ${(e as Error).message}`
      phase = 'ready'
      return
    } finally {
      active = null
    }
    heard = h
    if (recUrl) URL.revokeObjectURL(recUrl)
    recUrl = h.recording ? URL.createObjectURL(h.recording) : null
    if (h.transcript === null) return void (phase = 'selfgrade')
    if (!h.heardSpeech) return void (phase = 'nohear')

    let best: (SpeechGrade & { response: Response }) | null = null
    for (const r of node.responses) {
      const g = gradeSpeech(h.transcript, r.accepted, {
        keywords: r.keywords,
        engine: h.engine ?? undefined,
        cfg: config.speech,
        stripAccents: config.normalization.stripAccentsForGrading,
      })
      if (g.verdict === 'empty') return void (phase = 'nohear')
      if (!best || g.score > best.score) best = { ...g, response: r }
    }
    if (!best) return
    if (best.verdict !== 'fail') {
      log(best.score, false)
      return advance(best.response, h.transcript, best.verdict === 'partial' ? `Close. Also: ${best.best}` : undefined)
    }
    misses++
    miss = best
    phase = 'missed'
    if (node.fallback) say(node.fallback)
  }

  function choose(r: Response, outcome: number) {
    log(outcome, true)
    advance(r, r.accepted[0], outcome < 1 ? 'picked' : undefined)
  }
</script>

<header class="bar">
  <button class="x" onclick={onExit} aria-label="Leave role-play">✕</button>
  <strong class="title">{dialogue?.title ?? 'Role-play'}</strong>
  <button class="toggle" onclick={() => (showText = !showText)}>{showText ? 'Hide text' : 'Show text'}</button>
</header>

{#if error}
  <p class="bad">{error}</p>
{/if}

{#if dialogue}
  <p class="small muted">{dialogue.setting}{learnerRole ? ` You are: ${learnerRole}.` : ''}</p>

  <ol class="chat">
    {#each turns as t, i (i)}
      <li class={t.who}>
        {#if t.who === 'npc'}
          <span class="who small muted">{dialogue.roles.npc}</span>
          {#if showText || phase === 'end'}
            <span><TapText text={t.text} {dict} /></span>
            <span class="small muted">{t.translation}</span>
          {:else}
            <span class="muted">• • •</span>
          {/if}
          {#if t.line?.audio}<button class="replay" onclick={() => playAudio(lang, version, t.line!.audio!, rate)} aria-label="Replay">▶</button>{/if}
        {:else}
          <span>{t.text}</span>
          {#if t.note}<span class="small muted">{t.note}</span>{/if}
        {/if}
      </li>
    {/each}
  </ol>

  {#if phase === 'end'}
    <section class="card">
      <p class="big">¡Bien hecho!</p>
      <p class="small muted">Conversation finished. Tap any line above to look up words.</p>
      <button class="primary block" onclick={onExit}>Done</button>
    </section>
  {:else if node}
    <p class="small"><strong>You could:</strong> {node.responses.map((r) => r.intent.toLowerCase()).join(' · ')}</p>
    {#if examples}
      <ul class="small examples">{#each node.responses as r (r.intent)}<li>{r.accepted[0]}</li>{/each}</ul>
    {:else}
      <button class="link" onclick={() => (examples = true)}>Show examples</button>
    {/if}

    {#if phase === 'missed' && miss}
      <section class="card">
        <p><strong>Not quite.</strong> Closest: {miss.response.intent.toLowerCase()}</p>
        <WordDiff words={miss.words} />
        <p class="small muted">Heard: “{heard?.transcript}”</p>
        <div class="row">
          {#if recUrl}<button onclick={() => playUrl(recUrl!)}>▶ Me</button>{/if}
          <button onclick={() => choose(miss!.response, 1)}>I said that — count it</button>
        </div>
        {#if misses >= 2}
          <p class="small"><strong>Or pick a reply to keep going:</strong></p>
          <div class="picks">
            {#each node.responses as r (r.intent)}<button onclick={() => choose(r, 0.3)}>{r.accepted[0]}</button>{/each}
          </div>
        {/if}
      </section>
    {:else if phase === 'nohear'}
      <p><strong>Didn't catch that.</strong> Try again, a little louder or closer.</p>
    {:else if phase === 'selfgrade'}
      <section class="card">
        <p><strong>Which did you say?</strong> Speech checking is unavailable right now.</p>
        {#if recUrl}<button onclick={() => playUrl(recUrl!)}>▶ Me</button>{/if}
        <div class="picks">
          {#each node.responses as r (r.intent)}<button onclick={() => choose(r, 1)}>{r.accepted[0]}</button>{/each}
        </div>
      </section>
    {/if}

    {#if phase !== 'selfgrade'}
      <MicButton state={phase === 'listening' || phase === 'grading' ? phase : 'idle'} onclick={speak} label="Tap and answer" />
    {/if}
  {/if}
{:else if !error}
  <p class="muted">Loading…</p>
{/if}

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .title {
    flex: 1;
  }
  .x,
  .toggle {
    min-height: 44px;
    padding: 0 12px;
    background: none;
  }
  .chat {
    list-style: none;
    padding: 0;
    margin: 12px 0;
    display: grid;
    gap: 8px;
  }
  .chat li {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-width: 85%;
    padding: 10px 14px;
    border-radius: 16px;
    font-size: 18px;
  }
  .npc {
    background: var(--surface);
    border: 1px solid var(--border);
    padding-right: 48px !important;
  }
  .you {
    justify-self: end;
    background: color-mix(in srgb, var(--accent) 18%, var(--surface));
  }
  .replay {
    position: absolute;
    top: 6px;
    right: 6px;
    min-height: 36px;
    width: 36px;
    padding: 0;
    border-radius: 50%;
    background: none;
  }
  .examples {
    padding-left: 18px;
    margin: 4px 0 8px;
  }
  .picks {
    display: grid;
    gap: 6px;
    margin-top: 8px;
  }
  .picks button {
    justify-content: flex-start;
    text-align: left;
    font-weight: 500;
    background: var(--surface);
  }
  .big {
    font-size: 22px;
    font-weight: 700;
  }
</style>
