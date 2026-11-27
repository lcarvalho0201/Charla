// JSON export/import of all progress (SPEC §4.4). This is the real backup, because iOS can clear site data.
import type { Attempt, CharlaDB, ItemState, Profile, Settings } from './db'
import { updateSettings } from './db'

export const BACKUP_SCHEMA_VERSION = 1

export interface Backup {
  app: 'charla'
  schemaVersion: number
  exportedAt: string
  settings: Settings | null
  profiles: Profile[]
  itemStates: ItemState[]
  attempts: Attempt[]
}

export async function exportBackup(db: CharlaDB, now = new Date()): Promise<Backup> {
  return db.transaction('r', db.settings, db.profiles, db.itemStates, db.attempts, async () => ({
    app: 'charla' as const,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    settings: (await db.settings.get('global')) ?? null,
    profiles: await db.profiles.toArray(),
    itemStates: await db.itemStates.toArray(),
    attempts: await db.attempts.toArray(),
  }))
}

/** Throws a readable error if `data` isn't a backup this app version can read. */
export function validateBackup(data: unknown): Backup {
  const b = data as Partial<Backup> | null
  if (!b || typeof b !== 'object' || b.app !== 'charla') throw new Error('This file is not a Charla backup.')
  if (typeof b.schemaVersion !== 'number' || b.schemaVersion > BACKUP_SCHEMA_VERSION) {
    throw new Error('This backup comes from a newer version of Charla. Update the app first.')
  }
  for (const key of ['profiles', 'itemStates', 'attempts'] as const) {
    if (!Array.isArray(b[key])) throw new Error(`Backup is damaged: "${key}" is missing.`)
  }
  if (b.profiles!.some((p) => typeof p?.lang !== 'string')) throw new Error('Backup is damaged: a profile has no language.')
  return b as Backup
}

export interface ImportSummary {
  languages: string[]
  itemStates: number
  attempts: number
}

/**
 * replace: wipe everything, then load the backup.
 * merge: per item keep whichever copy was seen most recently; attempts are de-duplicated by timestamp+item.
 */
export async function importBackup(db: CharlaDB, raw: unknown, mode: 'replace' | 'merge'): Promise<ImportSummary> {
  const backup = validateBackup(raw)
  await db.transaction('rw', db.settings, db.profiles, db.itemStates, db.attempts, async () => {
    if (mode === 'replace') {
      await Promise.all([db.settings.clear(), db.profiles.clear(), db.itemStates.clear(), db.attempts.clear()])
      if (backup.settings) await db.settings.put({ ...backup.settings, id: 'global' })
      await db.profiles.bulkPut(backup.profiles)
      await db.itemStates.bulkPut(backup.itemStates)
      await db.attempts.bulkAdd(backup.attempts.map(({ id: _id, ...a }) => a))
      return
    }

    for (const p of backup.profiles) {
      const existing = await db.profiles.get(p.lang)
      if (!existing || (p.lastStudiedAt ?? '') > (existing.lastStudiedAt ?? '')) await db.profiles.put(p)
    }
    for (const s of backup.itemStates) {
      const existing = await db.itemStates.get([s.lang, s.itemId, s.skill])
      if (!existing || s.lastSeen > existing.lastSeen) await db.itemStates.put(s)
    }
    const seen = new Set((await db.attempts.toArray()).map((a) => `${a.ts}|${a.lang}|${a.itemId}`))
    const fresh = backup.attempts.filter((a) => !seen.has(`${a.ts}|${a.lang}|${a.itemId}`))
    await db.attempts.bulkAdd(fresh.map(({ id: _id, ...a }) => a))
    if (backup.settings && !(await db.settings.get('global'))) await db.settings.put({ ...backup.settings, id: 'global' })
  })
  return {
    languages: backup.profiles.map((p) => p.lang),
    itemStates: backup.itemStates.length,
    attempts: backup.attempts.length,
  }
}

export function backupFilename(now = new Date()): string {
  return `charla-backup-${now.toISOString().slice(0, 10)}.json`
}

/** Save via the iOS share sheet (Save to Files / iCloud Drive), falling back to a download. */
export async function saveBackupFile(db: CharlaDB): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const backup = await exportBackup(db)
  const file = new File([JSON.stringify(backup)], backupFilename(), { type: 'application/json' })
  let result: 'shared' | 'downloaded' | 'cancelled'
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Charla backup' })
      result = 'shared'
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'cancelled'
      throw e
    }
  } else {
    const url = URL.createObjectURL(file)
    const a = Object.assign(document.createElement('a'), { href: url, download: file.name })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    result = 'downloaded'
  }
  await updateSettings(db, { lastExportAt: backup.exportedAt })
  return result
}
