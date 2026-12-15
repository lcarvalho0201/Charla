<script lang="ts">
  // See the English, type the phrase. Lenient about case, punctuation and (with a note) accents.
  import Clip from '../../components/Clip.svelte'
  import Next from '../../components/Next.svelte'
  import { type Exercise, type Graded, firstLetters, gradeTyped } from '../../lib/lesson/exercises'
  import type { AudioRef } from '../../lib/pack'

  let {
    ex,
    lang,
    assist = 0,
    play,
    onsupport,
    onanswer,
    onnext,
  }: {
    ex: Extract<Exercise, { type: 'type-recall' }>
    lang: string
    assist?: number
    play: (a: AudioRef, slow?: boolean) => void
    onsupport: () => void
    onanswer: (outcome: number) => void
    onnext: () => void
  } = $props()

  let input = $state('')
  let asked = $state(false)
  let result = $state<Graded | null>(null)
  // support level 2+ shows the first letters up front
  const hint = $derived(asked || assist >= 2 ? firstLetters(ex.answers[0]) : '')

  function showHint() {
    asked = true
    onsupport()
  }

  function submit(e?: Event) {
    e?.preventDefault()
    if (result) return
    result = input.trim() ? gradeTyped(input, ex.answers) : { outcome: 0 }
    onanswer(result.outcome)
  }
</script>

<p class="kicker">How do you say…</p>
<p class="target">{ex.prompt}</p>

<form onsubmit={submit}>
  <input
    type="text"
    bind:value={input}
    {lang}
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    placeholder={hint || 'Type it'}
    disabled={!!result}
  />
  {#if !result}
    <div class="row actions">
      <button type="button" onclick={showHint} disabled={!!hint}>Hint</button>
      <button type="button" onclick={() => submit()}>I don't know</button>
      <button class="primary" type="submit" disabled={!input.trim()}>Check</button>
    </div>
  {/if}
</form>

{#if result}
  <p class="target">{ex.answers[0]}</p>
  {#if ex.audio}<Clip audio={ex.audio} {play} autoplay />{/if}
  <Next outcome={result.outcome} note={result.note ?? (result.outcome < 0.6 && input.trim() ? `You wrote: ${input}` : undefined)} {onnext} />
{/if}

<style>
  input {
    font-size: 20px;
  }
  .actions {
    margin-top: 12px;
  }
</style>
