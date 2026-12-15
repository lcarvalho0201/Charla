<script lang="ts">
  // Progress dashboard (SPEC §5.5): every language at a glance, then the detail of one (the active one by
  // default): level per skill, reviews due, this week's practice, weakest situations, most-forgotten items,
  // streaks and backup status. Each language is tracked separately.
  import { app, refresh } from '../lib/app-state.svelte'
  import { cefrOf } from '../lib/adaptive/rating'
  import { type Dashboard, dashboard, endOfDay, overallLevel } from '../lib/adaptive/stats'
  import { saveBackupFile } from '../lib/backup'
  import { db, type Skill } from '../lib/db'
  import { getLanguage } from '../lib/languages'
  import { isInstalled, loadPack } from '../lib/pack'

  const SKILLS: { id: Skill; label: string }[] = [
    { id: 'listening', label: 'Listening' },
    { id: 'speaking', label: 'Speaking' },
    { id: 'reading', label: 'Reading' },
    { id: 'vocab', label: 'Recall' },
  ]

  let selected = $state(app.settings?.activeLang ?? app.profiles[0]?.lang ?? '')
  const profile = $derived(app.profiles.find((p) => p.lang === selected))
  let dues = $state<Record<string, number>>({})
  let stats = $state.raw<Dashboard | null>(null)
  let unitTitle = $state.raw<(id: string) => string>((id) => id)
  let itemText = $state.raw<(id: string) => string>((id) => id)
  let message = $state('')

  // Reviews due today, per language (overview).
  $effect(() => {
    const eod = endOfDay(new Date())
    Promise.all(
      app.profiles.map(async (p) => [p.lang, await db.itemStates.where('[lang+due]').between([p.lang, ''], [p.lang, eod], true, true).count()] as const),
    ).then((rows) => (dues = Object.fromEntries(rows)))
  })

  // Detail for the selected language. Unit titles and item text come from its pack, if it's on the phone.
  $effect(() => {
    const lang = selected
    void profile?.lastStudiedAt
    stats = null
    if (!lang) return
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const version = getLanguage(lang)?.packVersion
    const pack = version ? isInstalled(lang, version).then((ok) => (ok ? loadPack(lang, version) : null)).catch(() => null) : Promise.resolve(null)
    Promise.all([
      db.itemStates.where('lang').equals(lang).toArray(),
      db.attempts.where('[lang+ts]').between([lang, since], [lang, '￿']).toArray(),
      pack,
    ]).then(([states, attempts, p]) => {
      const unitOf = new Map<string, string>()
      for (const u of p?.units ?? []) {
        for (const id of [...u.itemIds, ...(u.textIds ?? [])]) unitOf.set(id, u.id)
        unitOf.set(u.dialogueId, u.id)
      }
      // dialogue turns are logged as "<dialogue>:<node>"
      const find = (id: string) => unitOf.get(id) ?? unitOf.get(id.slice(0, id.lastIndexOf(':')))
      unitTitle = (id) => p?.units.find((u) => u.id === id)?.title ?? id
      // items by text; dialogue turns by the other person's line
      itemText = (id) => {
        const item = p?.items.get(id)
        if (item) return item.text
        const cut = id.lastIndexOf(':')
        return p?.dialogues.get(id.slice(0, cut))?.nodes[id.slice(cut + 1)]?.npc.text ?? id
      }
      if (selected === lang) stats = dashboard(states, attempts, find)
    })
  })

  function daysAgo(iso?: string) {
    if (!iso) return 'not yet'
    const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
    return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`
  }

  async function retakePlacement() {
    if (!profile) return
    await db.profiles.put({ ...$state.snapshot(profile), placementDone: false })
    await refresh()
    message = 'Open Learn to take the placement test.'
  }

  async function backupNow() {
    try {
      const r = await saveBackupFile(db)
      await refresh()
      message = r === 'cancelled' ? '' : 'Backup saved.'
    } catch (e) {
      message = `Backup failed: ${(e as Error).message}`
    }
  }

  const backupDays = $derived(
    app.settings?.lastExportAt ? Math.floor((Date.now() - Date.parse(app.settings.lastExportAt)) / 86_400_000) : null,
  )
  const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`
</script>

<h1>Progress</h1>
{#if message}<p class="banner" role="status">{message}</p>{/if}

{#if !app.profiles.length}
  <p>No languages started yet.</p>
{:else}
  <ul class="langs">
    {#each app.profiles as p (p.lang)}
      {@const lang = getLanguage(p.lang)}
      <li>
        <button class:selected={p.lang === selected} onclick={() => (selected = p.lang)}>
          <span class="flag" aria-hidden="true">{lang?.flag}</span>
          <span class="text">
            <span><strong>{lang?.name ?? p.lang}</strong> · {overallLevel(p.abilities)}</span>
            <span class="small muted">{dues[p.lang] ?? 0} due · studied {daysAgo(p.lastStudiedAt)} · 🔥 {p.streak.current}</span>
          </span>
        </button>
      </li>
    {/each}
  </ul>
  <p class="small muted">All languages: 🔥 {app.settings?.globalStreak.current ?? 0} days in a row (best {app.settings?.globalStreak.best ?? 0}).</p>

  {#if profile}
    <h2>{getLanguage(profile.lang)?.name ?? profile.lang}</h2>
    <section class="card">
      <table>
        <thead><tr><th>Skill</th><th>Level</th><th>Rating</th><th>Last 7 days</th></tr></thead>
        <tbody>
          {#each SKILLS as s (s.id)}
            {@const r = profile.abilities[s.id]}
            {@const w = stats?.week[s.id]}
            <tr>
              <td>{s.label}</td>
              <td><strong>{cefrOf(r.r)}</strong></td>
              <td>{Math.round(r.r)}{r.rd > 250 ? ' ?' : ''}</td>
              <td class="small">{w ? `${pct(w.correct, w.n)} of ${w.n}` : '—'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="small muted">
        {#if profile.placement}Placed at {profile.placement.level} {daysAgo(profile.placement.at)}.{:else}No placement test yet.{/if}
        A “?” means the rating is still uncertain.
      </p>
    </section>

    {#if stats}
      <section class="card">
        <dl class="kv">
          <dt>Reviews due today</dt>
          <dd>{stats.dueToday}</dd>
          <dt>Items being tracked</dt>
          <dd>{stats.tracked}</dd>
          <dt>Practice this week</dt>
          <dd>{stats.minutesWeek} min</dd>
          <dt>Streak</dt>
          <dd>{profile.streak.current} days (best {profile.streak.best})</dd>
        </dl>
      </section>

      {#if stats.weakUnits.length}
        <h2>Weakest situations</h2>
        <section class="card">
          <dl class="kv">
            {#each stats.weakUnits as u (u.unitId)}
              <dt>{unitTitle(u.unitId)}</dt>
              <dd>{Math.round(u.avg * 100)}% · {u.n} answers</dd>
            {/each}
          </dl>
        </section>
      {/if}

      {#if stats.lapses.length}
        <h2>Most forgotten</h2>
        <section class="card">
          <dl class="kv">
            {#each stats.lapses as s (s.itemId + s.skill)}
              <dt>{itemText(s.itemId)}</dt>
              <dd>{SKILLS.find((k) => k.id === s.skill)?.label ?? s.skill} · {s.lapses}×</dd>
            {/each}
          </dl>
        </section>
      {/if}
    {/if}

    <button class="block" onclick={retakePlacement}>{profile.placementDone ? 'Retake' : 'Take'} the placement test</button>
  {/if}

  <h2>Backup</h2>
  <section class="card backup">
    <p class="small {backupDays === null || backupDays >= 7 ? 'warn' : 'muted'}">
      {backupDays === null ? 'No backup yet.' : `Last backup ${daysAgo(app.settings?.lastExportAt)}.`}
    </p>
    <button onclick={backupNow}>Back up now</button>
  </section>
{/if}

<style>
  .langs {
    list-style: none;
    padding: 0;
    margin: 0 0 8px;
    display: grid;
    gap: 8px;
  }
  .langs button {
    width: 100%;
    justify-content: flex-start;
    gap: 12px;
    background: var(--surface);
    text-align: left;
    font-weight: 400;
    min-height: 60px;
  }
  .langs button.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .flag {
    font-size: 28px;
  }
  .text {
    display: flex;
    flex-direction: column;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: left;
    padding: 6px 4px;
    border-bottom: 1px solid var(--border);
  }
  th {
    font-size: 13px;
    color: var(--muted);
    font-weight: 500;
  }
  .backup {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .backup p {
    flex: 1;
    margin: 0;
  }
</style>
