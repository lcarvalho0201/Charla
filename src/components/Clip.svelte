<script lang="ts">
  // Play / slow-play buttons for one clip. `play` comes from the session (it applies the speed setting
  // and counts slow replays as support).
  import type { AudioRef } from '../lib/pack'

  let {
    audio,
    play,
    autoplay = false,
  }: { audio: AudioRef; play: (a: AudioRef, slow?: boolean) => void; autoplay?: boolean } = $props()

  $effect(() => {
    if (autoplay) play(audio)
  })
</script>

<div class="clip">
  <button class="primary" onclick={() => play(audio)}>▶ Play</button>
  <button onclick={() => play(audio, true)}>🐢 Slow</button>
  <span class="small muted">{audio.origin === 'native' ? `Native speaker${audio.speaker ? ` · ${audio.speaker}` : ''}` : 'Synthetic voice'}</span>
</div>

<style>
  .clip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 8px 0 16px;
  }
  .clip span {
    flex-basis: 100%;
  }
</style>
