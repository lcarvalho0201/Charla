<script lang="ts">
  // Text whose words can be tapped for an offline translation (pack dict.json).
  import { lookup, type Dict, type Lookup } from '../lib/dict'

  let { text, dict, onsupport }: { text: string; dict: Dict | null; onsupport?: () => void } = $props()

  // Splitting on a capture group keeps the separators: odd indices are words. A word starts with a letter
  // (an emoji's invisible variation selector is a combining mark, not a word).
  const parts = $derived(text.split(/(\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)?'?)/u))
  let open = $state<{ word: string; hits: Lookup[] } | null>(null)

  function tap(word: string) {
    open = { word, hits: dict ? lookup(dict, word) : [] }
    onsupport?.()
  }
</script>

<span class="tap">{#each parts as p, i (i)}{#if i % 2}<button class="w" onclick={() => tap(p)}>{p}</button>{:else}{p}{/if}{/each}</span>

{#if open}
  <div class="sheet" role="dialog" aria-label="Translation">
    <div class="head">
      <strong>{open.word}</strong>
      <button class="close" onclick={() => (open = null)} aria-label="Close">✕</button>
    </div>
    {#each open.hits as h (h.lemma)}
      <p>
        {#if h.lemma !== open.word.toLowerCase()}<span class="muted small">→ {h.lemma} </span>{/if}
        {#if h.pos}<em class="muted small">{h.pos} </em>{/if}
        {#if h.ipa}<span class="muted small">{h.ipa}</span>{/if}
        <br />{h.g.slice(0, 3).join('; ')}
      </p>
    {:else}
      <p class="muted">{dict ? 'Not in the offline dictionary.' : 'Dictionary still loading…'}</p>
    {/each}
  </div>
{/if}

<style>
  .tap {
    white-space: pre-wrap;
  }
  .w {
    display: inline;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    font: inherit;
    color: inherit;
    border-bottom: 1px dotted var(--muted);
  }
  .sheet {
    position: fixed;
    inset: auto 0 0 0;
    z-index: 20;
    max-width: 560px;
    margin: 0 auto;
    background: var(--surface);
    border-top: 1px solid var(--border);
    border-radius: var(--radius) var(--radius) 0 0;
    padding: 14px 16px calc(16px + env(safe-area-inset-bottom));
    box-shadow: 0 -6px 24px rgb(0 0 0 / 0.15);
  }
  .head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 8px;
  }
  .close {
    margin-left: auto;
    min-height: 40px;
    padding: 0 12px;
  }
  .sheet p {
    margin: 8px 0 0;
  }
</style>
