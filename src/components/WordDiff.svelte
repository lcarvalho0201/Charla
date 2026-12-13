<script lang="ts">
  // Word-by-word result: ✓ matched, missed words struck through, substitutions shown as "heard X".
  import type { WordDiff } from '../lib/speech/compare'

  let { words }: { words: WordDiff[] } = $props()
</script>

<p class="diff">
  {#each words as w, i (i)}
    {#if w.status === 'match'}<span class="ok">{w.expected}</span>
    {:else if w.status === 'missed'}<span class="bad missed" title="missed">{w.expected}</span>
    {:else if w.status === 'substituted'}<span class="warn">{w.expected}<small> (heard “{w.heard}”)</small></span>
    {:else}<span class="muted extra">+{w.heard}</span>{/if}{' '}
  {/each}
</p>

<style>
  .diff {
    font-size: 19px;
    line-height: 1.6;
  }
  .missed {
    text-decoration: line-through;
  }
  small {
    font-size: 13px;
  }
  .extra {
    font-size: 15px;
  }
</style>
