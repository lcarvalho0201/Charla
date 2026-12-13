<script lang="ts">
  import { onMount } from 'svelte'
  import { app, refresh, saveSettings } from '../lib/app-state.svelte'
  import { importBackup, saveBackupFile } from '../lib/backup'
  import { db, resetLanguage, type Settings } from '../lib/db'
  import { formatBytes, isStandalone, requestPersistence, storageInfo, type StorageInfo } from '../lib/device'
  import { getLanguage } from '../lib/languages'

  let storage = $state<StorageInfo | null>(null)
  let message = $state('')
  let importMode = $state<'merge' | 'replace'>('merge')
  let fileInput: HTMLInputElement

  const standalone = isStandalone()
  const daysSinceExport = $derived(
    app.settings?.lastExportAt ? Math.floor((Date.now() - Date.parse(app.settings.lastExportAt)) / 86_400_000) : null,
  )

  onMount(async () => {
    storage = await storageInfo()
  })

  async function persist() {
    const granted = await requestPersistence()
    storage = await storageInfo()
    message = granted ? 'Persistent storage granted.' : 'Safari did not grant persistent storage. Keep exporting backups.'
  }

  async function exportNow() {
    try {
      const r = await saveBackupFile(db)
      await refresh()
      message = r === 'cancelled' ? 'Export cancelled.' : 'Backup exported.'
    } catch (e) {
      message = `Export failed: ${(e as Error).message}`
    }
  }

  async function onFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    try {
      const summary = await importBackup(db, JSON.parse(await file.text()), importMode)
      await refresh()
      const names = summary.languages.map((c) => getLanguage(c)?.name ?? c).join(', ') || 'no languages'
      message = `Imported (${importMode}): ${names}; ${summary.itemStates} items, ${summary.attempts} attempts.`
    } catch (err) {
      message = `Import failed: ${(err as Error).message}`
    } finally {
      fileInput.value = ''
    }
  }

  async function reset(lang: string) {
    const name = getLanguage(lang)?.name ?? lang
    if (!confirm(`Delete all ${name} progress? Other languages are not affected.`)) return
    await resetLanguage(db, lang)
    if (app.settings?.activeLang === lang) await saveSettings({ activeLang: null })
    await refresh()
    message = `${name} progress reset.`
  }
</script>

<h1>Settings</h1>

{#if message}<p class="banner" role="status">{message}</p>{/if}

<h2>Backup</h2>
<section class="card">
  <p class="small muted">
    iOS can clear website data. Export a backup regularly and save it to Files or iCloud Drive.
    {#if daysSinceExport === null}<strong class="warn">No backup yet.</strong>
    {:else}Last backup: {daysSinceExport === 0 ? 'today' : `${daysSinceExport} days ago`}.{/if}
  </p>
  <button class="primary block" onclick={exportNow}>Export backup</button>
  <div class="row import">
    <select bind:value={importMode} aria-label="Import mode">
      <option value="merge">Merge (keep newest)</option>
      <option value="replace">Replace everything</option>
    </select>
    <button onclick={() => fileInput.click()}>Import…</button>
  </div>
  <input bind:this={fileInput} type="file" accept="application/json,.json" hidden onchange={onFile} />
</section>

<h2>Storage</h2>
<section class="card">
  <dl class="kv">
    <dt>Opened from home screen</dt>
    <dd class={standalone ? 'ok' : 'warn'}>{standalone ? 'Yes' : 'No: add to Home Screen'}</dd>
    <dt>Persistent storage</dt>
    <dd class={storage?.persisted ? 'ok' : 'warn'}>{storage?.persisted == null ? 'unknown' : storage.persisted ? 'Granted' : 'Not granted'}</dd>
    <dt>Used</dt>
    <dd>{formatBytes(storage?.usage ?? null)}</dd>
    <dt>Available quota</dt>
    <dd>{formatBytes(storage?.quota ?? null)}</dd>
  </dl>
  {#if !storage?.persisted}<button class="block persist" onclick={persist}>Request persistent storage</button>{/if}
</section>

<h2>Speaking</h2>
<section class="card">
  <select
    value={app.settings?.engine}
    onchange={(e) => saveSettings({ engine: (e.target as HTMLSelectElement).value as Settings['engine'] })}
    aria-label="Speech checking"
  >
    <option value="auto">Automatic (on-device, online fallback)</option>
    <option value="whisper">On-device only (works offline)</option>
    <option value="webspeech">Apple online recognition</option>
    <option value="self">Grade myself (no speech checking)</option>
  </select>
  <p class="small muted hint">
    Automatic checks speech on this phone and uses Apple's online recognizer only if the on-device engine fails. If
    nothing can check, you grade yourself.
  </p>
</section>

<h2>Appearance</h2>
<section class="card">
  <select
    value={app.settings?.theme}
    onchange={(e) => saveSettings({ theme: (e.target as HTMLSelectElement).value as Settings['theme'] })}
    aria-label="Theme"
  >
    <option value="system">Match system</option>
    <option value="light">Light</option>
    <option value="dark">Dark</option>
  </select>
</section>

{#if app.profiles.length}
  <h2>Reset a language</h2>
  <section class="card">
    {#each app.profiles as p (p.lang)}
      <button class="danger block reset" onclick={() => reset(p.lang)}>Reset {getLanguage(p.lang)?.name ?? p.lang}</button>
    {/each}
  </section>
{/if}

<p class="small muted">Charla {__APP_VERSION__}</p>

<style>
  .hint {
    margin: 8px 0 0;
  }
  .import,
  .persist {
    margin-top: 8px;
  }
  .reset + .reset {
    margin-top: 8px;
  }
</style>
