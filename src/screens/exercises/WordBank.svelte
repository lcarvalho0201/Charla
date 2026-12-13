<script lang="ts">
  // Hear a sentence, rebuild it from word tiles (the bank has a few near-sounding extras).
  import Clip from '../../components/Clip.svelte'
  import Next from '../../components/Next.svelte'
  import TapText from '../../components/TapText.svelte'
  import type { Dict } from '../../lib/dict'
  import { type Exercise, type Graded, gradeWords } from '../../lib/lesson/exercises'
  import type { AudioRef } from '../../lib/pack'

  let {
    ex,
    dict,
    play,
    onsupport,
    onanswer,
    onnext,
  }: {
    ex: Extract<Exercise, { type: 'pick-words-heard' }>
    dict: Dict | null
    play: (a: AudioRef, slow?: boolean) => void
    onsupport: () => void
    onanswer: (outcome: number) => void
    onnext: () => void
  } = $props()

  let chosen = $state<number[]>([]) // indices into ex.bank, in answer order
  let result = $state<Graded | null>(null)

  function check() {
    result = gradeWords(chosen.map((i) => ex.bank[i]), ex.words)
    onanswer(result.outcome)
  }
</script>

<p class="kicker">Tap the words you hear, in order</p>
<Clip audio={ex.audio} {play} autoplay />

<div class="answer" aria-label="Your answer">
  {#each chosen as b, k (b)}
    <button class="tile" disabled={!!result} onclick={() => (chosen = chosen.filter((_, j) => j !== k))}>{ex.bank[b]}</button>
  {:else}
    <span class="muted small">Your sentence appears here</span>
  {/each}
</div>

<div class="bank">
  {#each ex.bank as word, i (i)}
    <button class="tile" disabled={!!result || chosen.includes(i)} onclick={() => (chosen = [...chosen, i])}>{word}</button>
  {/each}
</div>

{#if result}
  <p class="target"><TapText text={ex.text} {dict} {onsupport} /></p>
  <p class="muted small">{ex.translation}</p>
  <Next outcome={result.outcome} {onnext} />
{:else}
  <button class="primary block" disabled={!chosen.length} onclick={check}>Check</button>
{/if}

<style>
  .answer {
    min-height: 64px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 0 12px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }
  .bank {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 16px;
  }
  .tile {
    min-height: 44px;
    padding: 0 14px;
    font-weight: 500;
    background: var(--surface);
  }
  .bank .tile:disabled {
    opacity: 0.25;
  }
  .answer .tile:disabled {
    opacity: 1;
  }
</style>
