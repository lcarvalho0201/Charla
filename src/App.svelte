<script lang="ts">
  import { onMount } from 'svelte'
  import { app, refresh, ui } from './lib/app-state.svelte'
  import { cleanupStaleStorage } from './lib/cleanup'
  import { requestPersistence } from './lib/device'
  import Home from './screens/Home.svelte'
  import Progress from './screens/Progress.svelte'
  import SpeechLab from './screens/SpeechLab.svelte'
  import Settings from './screens/Settings.svelte'

  type Tab = 'home' | 'progress' | 'lab' | 'settings'
  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'home', label: 'Learn', icon: '💬' },
    { id: 'progress', label: 'Progress', icon: '📈' },
    { id: 'lab', label: 'Speech lab', icon: '🎙️' },
    { id: 'settings', label: 'Settings', icon: '⚙️' },
  ]

  let tab = $state<Tab>((location.hash.slice(1) as Tab) || 'home')

  function go(t: Tab) {
    tab = t
    history.replaceState(null, '', `#${t}`)
    scrollTo(0, 0)
  }

  onMount(() => {
    refresh()
    requestPersistence()
    cleanupStaleStorage()
  })
</script>

<main>
  {#if !app.ready}
    <p class="muted">Loading…</p>
  {:else if tab === 'home'}
    <Home />
  {:else if tab === 'progress'}
    <Progress />
  {:else if tab === 'lab'}
    <SpeechLab />
  {:else}
    <Settings />
  {/if}
</main>

{#if !ui.immersive}
<nav>
  {#each tabs as t (t.id)}
    <button class:active={tab === t.id} onclick={() => go(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
      <span class="icon" aria-hidden="true">{t.icon}</span>
      <span class="label">{t.label}</span>
    </button>
  {/each}
</nav>
{/if}

<style>
  nav {
    position: fixed;
    inset: auto 0 0 0;
    display: flex;
    background: var(--surface);
    border-top: 1px solid var(--border);
    padding-bottom: env(safe-area-inset-bottom);
    z-index: 10;
  }
  nav button {
    flex: 1;
    flex-direction: column;
    gap: 2px;
    height: var(--tabbar-h);
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
  }
  nav button.active {
    color: var(--accent);
  }
  .icon {
    font-size: 22px;
    line-height: 1;
  }
</style>
