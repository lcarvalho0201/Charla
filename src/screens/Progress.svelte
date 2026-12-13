<script lang="ts">
  import { app } from '../lib/app-state.svelte'
  import { db, SKILLS, type Attempt } from '../lib/db'
  import { getLanguage } from '../lib/languages'

  // Last 7 days of answers per language and skill (first look at the logged attempts; Phase 5 adds the dashboard).
  type Week = Record<string, { n: number; score: number; minutes: number }>
  let weeks = $state<Record<string, Week>>({})

  $effect(() => {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
    const langs = app.profiles.map((p) => p.lang)
    Promise.all(
      langs.map(async (lang) => {
        const list: Attempt[] = await db.attempts.where('[lang+ts]').between([lang, since], [lang, '\uffff']).toArray()
        const week: Week = {}
        for (const a of list) {
          const w = (week[a.skill] ??= { n: 0, score: 0, minutes: 0 })
          w.n++
          w.score += a.outcome
          w.minutes += Math.min(a.latencyMs, 120_000) / 60_000
        }
        return [lang, week] as const
      }),
    ).then((rows) => (weeks = Object.fromEntries(rows)))
  })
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
      {#each Object.entries(weeks[p.lang] ?? {}) as [skill, w] (skill)}
        <dt>{skill} · 7 days</dt>
        <dd>{w.n} answers · {Math.round((w.score / w.n) * 100)}%</dd>
      {/each}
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
