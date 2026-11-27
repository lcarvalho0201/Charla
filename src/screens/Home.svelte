<script lang="ts">
  import { activeProfile, app, selectLanguage } from '../lib/app-state.svelte'
  import { LANGUAGES, getLanguage } from '../lib/languages'

  const active = $derived(getLanguage(app.settings?.activeLang ?? ''))
  const profile = $derived(activeProfile())

  function started(code: string) {
    return app.profiles.find((p) => p.lang === code)
  }

  function daysAgo(iso?: string) {
    if (!iso) return 'not studied yet'
    const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
    return d === 0 ? 'studied today' : d === 1 ? 'studied yesterday' : `studied ${d} days ago`
  }
</script>

<h1>Charla</h1>

{#if active && profile}
  <section class="card current">
    <div class="flag" aria-hidden="true">{active.flag}</div>
    <div>
      <div class="name">{active.name}</div>
      <div class="muted small">{active.region} · {daysAgo(profile.lastStudiedAt)} · 🔥 {profile.streak.current}</div>
    </div>
  </section>
  {#if active.packVersion}
    <button class="primary block">Start session</button>
  {:else}
    <p class="banner">The {active.name} content pack hasn't been built yet. Lessons arrive in Phases 2–3. For now, try the Speech lab.</p>
  {/if}
{:else}
  <p class="muted">Pick a language to start. You can switch any time; each one keeps its own progress.</p>
{/if}

<h2>Languages</h2>
<ul class="langs">
  {#each LANGUAGES as lang (lang.code)}
    {@const p = started(lang.code)}
    <li>
      <button class:selected={lang.code === app.settings?.activeLang} onclick={() => selectLanguage(lang.code)}>
        <span class="flag" aria-hidden="true">{lang.flag}</span>
        <span class="text">
          <span class="name">{lang.name}</span>
          <span class="muted small">
            {lang.packVersion ? `Pack ${lang.packVersion}` : 'Pack not built yet'} · {p ? daysAgo(p.lastStudiedAt) : 'not started'}
          </span>
        </span>
        {#if lang.code === app.settings?.activeLang}<span class="check" aria-label="active">✓</span>{/if}
      </button>
    </li>
  {/each}
</ul>

<style>
  .current {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .flag {
    font-size: 34px;
    line-height: 1;
  }
  .name {
    font-weight: 700;
    font-size: 19px;
  }
  .langs {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 8px;
  }
  .langs button {
    width: 100%;
    min-height: 68px;
    justify-content: flex-start;
    gap: 14px;
    background: var(--surface);
    text-align: left;
    font-weight: 400;
  }
  .langs button.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
  }
  .text .name {
    font-size: 17px;
  }
  .check {
    color: var(--accent);
    font-size: 20px;
    font-weight: 700;
  }
  button.block {
    margin-bottom: 8px;
  }
</style>
