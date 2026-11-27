<script lang="ts">
  import { app } from '../lib/app-state.svelte'
  import { SKILLS } from '../lib/db'
  import { getLanguage } from '../lib/languages'
</script>

<h1>Progress</h1>
<p class="muted">Full dashboard in Phase 5. Each language is tracked separately.</p>

{#each app.profiles as p (p.lang)}
  {@const lang = getLanguage(p.lang)}
  <section class="card">
    <h2 class="title">{lang?.flag} {lang?.name ?? p.lang}{p.lang === app.settings?.activeLang ? ' · active' : ''}</h2>
    <dl class="kv">
      {#each SKILLS as s (s)}
        <dt>{s}</dt>
        <dd>{Math.round(p.abilities[s].r)}</dd>
      {/each}
      <dt>streak</dt>
      <dd>{p.streak.current} (best {p.streak.best})</dd>
      <dt>started</dt>
      <dd>{new Date(p.createdAt).toLocaleDateString()}</dd>
    </dl>
  </section>
{:else}
  <p>No languages started yet.</p>
{/each}

<style>
  .title {
    margin-top: 0;
  }
</style>
