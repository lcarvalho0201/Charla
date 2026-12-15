<script lang="ts">
  // Multiple-choice tasks: hear and pick the meaning, read and pick the meaning, hear a line and pick a
  // reply, and minimal pairs (which word do you hear?).
  import Clip from '../../components/Clip.svelte'
  import Next from '../../components/Next.svelte'
  import TapText from '../../components/TapText.svelte'
  import type { Dict } from '../../lib/dict'
  import type { Exercise } from '../../lib/lesson/exercises'
  import type { AudioRef } from '../../lib/pack'

  type ChoiceExercise = Extract<Exercise, { options: string[] }>
  let {
    ex,
    dict,
    assist = 0,
    peekable = true,
    play,
    onsupport,
    onanswer,
    onnext,
  }: {
    ex: ChoiceExercise
    dict: Dict | null
    assist?: number
    peekable?: boolean // false in the placement test: reading the text would inflate listening
    play: (a: AudioRef, slow?: boolean) => void
    onsupport: () => void
    onanswer: (outcome: number) => void
    onnext: () => void
  } = $props()

  let picked = $state<number | null>(null)
  let peeked = $state(false)
  const answered = $derived(picked !== null)
  // support level 3 shows the Spanish text from the start (never the meaning: that's the question)
  const showText = $derived(answered || peeked || assist >= 3)

  const heading = $derived(
    {
      'listen-comprehension': 'What does it mean?',
      'tap-meaning': 'What does it mean?',
      'choose-response': 'Listen, then pick the best reply',
      'minimal-pair-hear': 'Which word do you hear?',
    }[ex.type],
  )

  function pick(i: number) {
    if (answered) return
    picked = i
    onanswer(i === ex.answer ? 1 : 0)
  }

  function peek() {
    peeked = true
    onsupport()
  }
</script>

<p class="kicker">{heading}</p>

{#if ex.type === 'listen-comprehension'}
  {#if ex.challenge}<p class="badge">Real-speed challenge</p>{/if}
  <Clip audio={ex.audio} {play} autoplay />
  {#if showText}
    <p class="target"><TapText text={ex.text} {dict} {onsupport} /></p>
  {:else if peekable}
    <button class="link" onclick={peek}>Show text</button>
  {/if}
{:else if ex.type === 'tap-meaning'}
  <p class="target"><TapText text={ex.text} {dict} {onsupport} /></p>
  {#if answered && ex.audio}<Clip audio={ex.audio} {play} autoplay />{/if}
{:else if ex.type === 'choose-response'}
  {#if ex.npc.audio}<Clip audio={ex.npc.audio} {play} autoplay />{/if}
  {#if showText}
    <p class="target"><TapText text={ex.npc.text} {dict} {onsupport} /></p>
    <p class="muted small">{ex.npc.translation}</p>
  {:else}
    <button class="link" onclick={peek}>Show text</button>
  {/if}
{:else}
  <Clip audio={ex.audio} {play} autoplay />
{/if}

<div class="options" class:pair={ex.type === 'minimal-pair-hear'}>
  {#each ex.options as option, i (i)}
    <button
      class="option"
      class:right={answered && i === ex.answer}
      class:wrong={picked === i && i !== ex.answer}
      disabled={answered}
      onclick={() => pick(i)}
    >
      <span>{option}</span>
      {#if ex.type === 'minimal-pair-hear' && answered}<span class="small muted">{ex.glosses[i]}</span>{/if}
    </button>
  {/each}
</div>

{#if answered}
  <Next outcome={picked === ex.answer ? 1 : 0} note={picked === ex.answer ? undefined : `Answer: ${ex.options[ex.answer]}`} {onnext} />
{/if}

<style>
  .options {
    display: grid;
    gap: 8px;
  }
  .options.pair {
    grid-template-columns: 1fr 1fr;
  }
  .option {
    min-height: 56px;
    flex-direction: column;
    justify-content: center;
    font-weight: 500;
    text-align: center;
    padding: 8px 14px;
    background: var(--surface);
  }
  .pair .option {
    font-size: 22px;
    min-height: 80px;
  }
  .option:disabled {
    opacity: 1;
  }
  .right {
    border: 2px solid var(--ok);
    color: var(--ok);
  }
  .wrong {
    border: 2px solid var(--bad);
    color: var(--bad);
  }
</style>
