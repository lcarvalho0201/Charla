<script lang="ts">
  // Big round mic button: tap to speak; while listening, tap again to stop early.
  let {
    state,
    onclick,
    label = 'Tap and speak',
  }: { state: 'idle' | 'listening' | 'grading'; onclick: () => void; label?: string } = $props()
</script>

<div class="mic">
  <button class:listening={state === 'listening'} disabled={state === 'grading'} {onclick} aria-label={state === 'listening' ? 'Stop' : label}>
    {state === 'grading' ? '…' : state === 'listening' ? '■' : '🎙'}
  </button>
  <span class="small muted">{state === 'listening' ? 'Listening… stops when you pause' : state === 'grading' ? 'Checking…' : label}</span>
</div>

<style>
  .mic {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    margin: 20px 0;
  }
  button {
    width: 88px;
    height: 88px;
    border-radius: 50%;
    padding: 0;
    font-size: 34px;
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
  }
  .listening {
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%,
    100% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 50%, transparent);
    }
    50% {
      box-shadow: 0 0 0 14px color-mix(in srgb, var(--accent) 0%, transparent);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .listening {
      animation: none;
      outline: 4px solid var(--accent);
      outline-offset: 4px;
    }
  }
</style>
