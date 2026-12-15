<script lang="ts">
  import { activeProfile, app, refresh, selectLanguage } from '../lib/app-state.svelte'
  import { CEFR } from '../lib/adaptive/rating'
  import { saveBackupFile } from '../lib/backup'
  import { db } from '../lib/db'
  import { formatBytes } from '../lib/device'
  import { LANGUAGES, getLanguage } from '../lib/languages'
  import { fetchManifest, installPack, installedVersions, isInstalled, loadPack, removePack, type Manifest, type Unit } from '../lib/pack'
  import { downloadEngine, engineOffline } from '../lib/speech/engine.svelte'
  import Library from './Library.svelte'
  import Placement from './Placement.svelte'
  import RolePlay from './RolePlay.svelte'
  import Session from './Session.svelte'

  const active = $derived(getLanguage(app.settings?.activeLang ?? ''))
  const profile = $derived(activeProfile())

  let manifest = $state<Manifest | null>(null)
  let installed = $state(false)
  let olderVersion = $state<string | null>(null) // an earlier pack is on the phone: offer an update
  let progress = $state<number | null>(null)
  let packError = $state('')
  let browsing = $state(false)
  let units = $state<Unit[]>([])
  let sessionUnit = $state<string | null>(null)
  let rolePlayUnit = $state<string | null>(null)
  let placing = $state(false)
  let due = $state(0)

  // Reviews due now for the active language (refreshed whenever progress changes).
  $effect(() => {
    const lang = profile?.lang
    void profile?.lastStudiedAt
    void profile?.placement
    if (!lang) return
    db.itemStates
      .where('[lang+due]')
      .between([lang, ''], [lang, new Date().toISOString()], true, true)
      .count()
      .then((n) => (due = n))
  })

  // Units below the placement level can be skipped: their phrases are in the review pool.
  const placed = $derived(CEFR.indexOf((profile?.placement?.level ?? 'A1') as never))
  const skippable = (u: Unit) => CEFR.indexOf(u.cefr as never) < placed

  // Backup reminder: after studying, if there's no backup or the last one is over a week old.
  const backupDays = $derived(
    app.settings?.lastExportAt ? Math.floor((Date.now() - Date.parse(app.settings.lastExportAt)) / 86_400_000) : null,
  )
  const remindBackup = $derived(!!profile?.lastStudiedAt && (backupDays === null || backupDays >= 7))
  let backupMsg = $state('')
  async function backupNow() {
    try {
      const r = await saveBackupFile(db)
      await refresh()
      backupMsg = r === 'cancelled' ? '' : 'Backup saved.'
    } catch (e) {
      backupMsg = `Backup failed: ${(e as Error).message}`
    }
  }

  // Lesson list, once the pack is on the phone.
  $effect(() => {
    const lang = active
    units = []
    if (!installed || !lang?.packVersion) return
    loadPack(lang.code, lang.packVersion).then((p) => (units = p.units), () => {})
  })

  const sessionsDone = (id: string) => profile?.unitSessions?.[id] ?? 0
  // Next up: the first unit with the fewest completed sessions, skipping units below the placed level.
  const nextUnit = $derived.by(() => {
    const open = units.filter((u) => !skippable(u))
    return (open.length ? open : units).reduce<Unit | null>((best, u) => (!best || sessionsDone(u.id) < sessionsDone(best.id) ? u : best), null)
  })
  // Speech engine (shared by all languages): stored for offline use alongside a pack.
  let engineReady = $state(false)
  let engineBusy = $state(false)
  let engineError = $state('')

  engineOffline().then((v) => (engineReady = v))

  async function getEngine() {
    engineBusy = true
    engineError = ''
    try {
      await downloadEngine()
      engineReady = true
    } catch (e) {
      engineError = `Speech engine download failed: ${(e as Error).message}. Try again on Wi-Fi.`
    } finally {
      engineBusy = false
    }
  }

  // Re-check the pack whenever the active language changes.
  $effect(() => {
    const lang = active
    manifest = null
    installed = false
    packError = ''
    browsing = false
    sessionUnit = null
    rolePlayUnit = null
    placing = false
    if (!lang?.packVersion) return
    const version = lang.packVersion
    olderVersion = null
    isInstalled(lang.code, version).then((v) => (installed = v))
    installedVersions(lang.code).then((vs) => (olderVersion = vs.find((v) => v !== version) ?? null))
    fetchManifest(lang.code, version).then((m) => (manifest = m)).catch(() => {
      if (!navigator.onLine) packError = 'Connect to the internet once to download this pack.'
    })
  })

  async function download() {
    if (!active?.packVersion) return
    packError = ''
    progress = 0
    try {
      await installPack(active.code, active.packVersion, (done, total) => (progress = done / total))
      installed = true
      olderVersion = null
      if (!engineReady) await getEngine()
    } catch (e) {
      packError = `Download failed: ${(e as Error).message}. Try again on Wi-Fi.`
    } finally {
      progress = null
    }
  }

  async function remove() {
    if (!active || !confirm(`Remove the ${active.name} pack from this phone? Your progress is kept.`)) return
    await removePack(active.code)
    installed = false
  }

  function started(code: string) {
    return app.profiles.find((p) => p.lang === code)
  }

  function daysAgo(iso?: string) {
    if (!iso) return 'not studied yet'
    const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
    return d === 0 ? 'studied today' : d === 1 ? 'studied yesterday' : `studied ${d} days ago`
  }
</script>

{#if placing && active?.packVersion}
  <Placement lang={active.code} version={active.packVersion} onExit={() => (placing = false)} />
{:else if sessionUnit && active?.packVersion}
  <Session lang={active.code} version={active.packVersion} unitId={sessionUnit} onExit={() => (sessionUnit = null)} />
{:else if rolePlayUnit && active?.packVersion}
  <RolePlay lang={active.code} version={active.packVersion} unitId={rolePlayUnit} onExit={() => (rolePlayUnit = null)} />
{:else if browsing && active?.packVersion}
  <Library lang={active.code} version={active.packVersion} onBack={() => (browsing = false)} />
{:else}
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
    <section class="card">
      <div class="pack-head">
        <strong>{active.name} pack {active.packVersion}</strong>
        <span class="small {installed ? 'ok' : 'muted'}">{installed ? '✓ On this phone' : 'Not downloaded'}</span>
      </div>
      {#if manifest}
        <p class="small muted">
          {manifest.counts.units} units · {manifest.counts.sentence} sentences · {manifest.counts.word} words ·
          {formatBytes(manifest.audioBytes + Object.values(manifest.files).reduce((a, f) => a + f.bytes, 0))}
        </p>
      {/if}
      {#if packError}<p class="small bad">{packError}</p>{/if}
      {#if progress !== null}
        <progress max="1" value={progress}></progress>
        <p class="small muted">Downloading… {Math.round(progress * 100)}%</p>
      {:else if installed}
        <div class="row">
          <button class="primary" onclick={() => (browsing = true)}>Browse pack</button>
          <button class="danger" onclick={remove}>Remove</button>
        </div>
      {:else}
        {#if olderVersion}
          <p class="small muted">Update from {olderVersion}: only changed files download; audio you already have is reused.</p>
          <button class="primary block" onclick={download}>Update pack</button>
        {:else}
          <button class="primary block" onclick={download}>Download for offline use</button>
        {/if}
      {/if}
    </section>
    <section class="card engine">
      <span class="small">🎙 Offline speech grading</span>
      {#if engineReady}
        <span class="small ok">✓ On this phone</span>
      {:else if engineBusy}
        <span class="small muted">Downloading… (about 105 MB)</span>
      {:else}
        <button onclick={getEngine}>Download (105 MB)</button>
      {/if}
      {#if engineError}<p class="small bad">{engineError}</p>{/if}
    </section>
    {#if remindBackup}
      <section class="card backup">
        <p class="small">
          💾 {backupDays === null ? 'No backup yet.' : `Last backup ${backupDays} days ago.`} iOS can clear app data; save a copy to Files or iCloud Drive.
        </p>
        <button onclick={backupNow}>Back up now</button>
      </section>
    {/if}
    {#if backupMsg}<p class="small ok">{backupMsg}</p>{/if}
    {#if installed && !profile.placementDone}
      <section class="card">
        <p><strong>Find your level</strong> · about 5 minutes</p>
        <p class="small muted">12 short clips to understand and 4 sentences to say. Lessons below your level become skippable.</p>
        <button class="primary block" onclick={() => (placing = true)}>Take the placement test</button>
      </section>
    {/if}
    {#if installed && nextUnit}
      <button class="primary block start" onclick={() => (sessionUnit = nextUnit!.id)}>
        Start session · {nextUnit.title}
      </button>
      <p class="small muted due">
        {due ? `${due} review${due === 1 ? '' : 's'} due: they come first in a session.` : 'No reviews due.'}
        {#if profile.placement}Level {profile.placement.level}.{/if}
      </p>
      <h2>Lessons</h2>
      <ul class="units">
        {#each units as u (u.id)}
          <li>
            <button class="unit" onclick={() => (sessionUnit = u.id)}>
              <span class="cefr">{u.cefr}</span>
              <span class="text"><span>{u.title}</span><span class="muted small">{u.situation}</span></span>
              <span class="small {sessionsDone(u.id) ? 'ok' : 'muted'}">
                {sessionsDone(u.id) ? `✓ ${sessionsDone(u.id)}` : skippable(u) ? 'Skippable' : ''}
              </span>
            </button>
            <button class="rp" onclick={() => (rolePlayUnit = u.id)} aria-label={`Role-play: ${u.title}`}>🎭</button>
          </li>
        {/each}
      </ul>
      <p class="small muted">Tap a unit for a lesson, or 🎭 to have its conversation out loud.</p>
    {/if}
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

{/if}

<style>
  .start {
    margin-bottom: 4px;
  }
  .due {
    margin: 0 0 8px;
  }
  .backup {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .backup p {
    margin: 0;
    flex: 1;
  }
  .units {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 8px;
  }
  .units li {
    display: flex;
    gap: 8px;
  }
  .units .rp {
    min-width: 60px;
    padding: 0;
    font-size: 22px;
    background: var(--surface);
  }
  .units .unit {
    flex: 1;
    justify-content: flex-start;
    text-align: left;
    background: var(--surface);
    font-weight: 400;
    gap: 12px;
    padding: 10px 14px;
    min-height: 60px;
  }
  .units .cefr {
    font-weight: 700;
    color: var(--accent);
    width: 2.2em;
  }
  .units .text {
    display: flex;
    flex-direction: column;
    flex: 1;
  }
  .engine {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .engine p {
    flex-basis: 100%;
    margin: 0;
  }
  .pack-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 6px;
  }
  progress {
    width: 100%;
    height: 10px;
    accent-color: var(--accent);
  }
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
