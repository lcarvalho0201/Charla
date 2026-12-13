<script lang="ts">
  // A real-world text (menu, chat, sign…) or a short passage: read with tap-to-translate, then answer.
  import Clip from '../../components/Clip.svelte'
  import Next from '../../components/Next.svelte'
  import TapText from '../../components/TapText.svelte'
  import type { Dict } from '../../lib/dict'
  import type { Exercise } from '../../lib/lesson/exercises'
  import type { AudioRef } from '../../lib/pack'

  let {
    ex,
    dict,
    play,
    onsupport,
    onanswer,
    onnext,
  }: {
    ex: Extract<Exercise, { type: 'read-passage' | 'read-realworld' }>
    dict: Dict | null
    play: (a: AudioRef, slow?: boolean) => void
    onsupport: () => void
    onanswer: (outcome: number) => void
    onnext: () => void
  } = $props()

  const t = $derived(ex.text)
  let picks = $state<(number | null)[]>([])
  let checked = $state(false)
  const score = $derived(t.questions.filter((q, i) => picks[i] === q.answer).length / Math.max(1, t.questions.length))

  function check() {
    checked = true
    onanswer(score)
  }
</script>

<p class="kicker">Read · {t.type} · tap any word for a translation</p>
<h2 class="title">{t.title}</h2>
<section class="card body"><TapText text={t.body} {dict} {onsupport} /></section>
{#if t.audio}<Clip audio={t.audio} {play} />{/if}

{#each t.questions as q, qi (qi)}
  <p class="q"><strong>{q.q}</strong></p>
  <div class="opts">
    {#each q.options as o, oi (oi)}
      <button
        class="opt"
        class:sel={picks[qi] === oi}
        class:right={checked && oi === q.answer}
        class:wrong={checked && picks[qi] === oi && oi !== q.answer}
        disabled={checked}
        onclick={() => (picks[qi] = oi)}>{o}</button
      >
    {/each}
  </div>
{/each}

{#if checked}
  <Next outcome={score} note={`${Math.round(score * t.questions.length)} of ${t.questions.length} right`} {onnext} />
{:else}
  <button class="primary block" disabled={t.questions.some((_, i) => picks[i] == null)} onclick={check}>Check</button>
{/if}

<style>
  .title {
    margin-top: 0;
  }
  .body {
    font-size: 18px;
  }
  .q {
    margin: 16px 0 8px;
  }
  .opts {
    display: grid;
    gap: 6px;
    margin-bottom: 8px;
  }
  .opt {
    justify-content: flex-start;
    text-align: left;
    font-weight: 400;
    background: var(--surface);
    padding: 8px 14px;
  }
  .opt:disabled {
    opacity: 1;
  }
  .sel {
    border: 2px solid var(--accent);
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
