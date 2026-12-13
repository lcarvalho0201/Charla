<script lang="ts">
  // Result bar shown after answering: verdict, optional note, Continue.
  let { outcome, note, onnext }: { outcome: number; note?: string; onnext: () => void } = $props()
  const verdict = $derived(outcome >= 0.85 ? '✓ Correct' : outcome >= 0.6 ? '≈ Nearly' : '✗ Not quite')
</script>

<div class="next" class:ok={outcome >= 0.85} class:warn={outcome >= 0.6 && outcome < 0.85} class:bad={outcome < 0.6}>
  <div>
    <strong>{verdict}</strong>
    {#if note}<div class="small note">{note}</div>{/if}
  </div>
  <!-- svelte-ignore a11y_autofocus -->
  <button class="primary" onclick={onnext} autofocus>Continue</button>
</div>

<style>
  .next {
    position: sticky;
    bottom: calc(8px + env(safe-area-inset-bottom));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 16px;
    padding: 12px 12px 12px 16px;
    border-radius: var(--radius);
    background: var(--surface);
    border: 2px solid currentColor;
  }
  .note {
    color: var(--text);
  }
</style>
