import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exportBackup, importBackup, validateBackup } from '../src/lib/backup'
import { CharlaDB, switchLanguage, type ItemState } from '../src/lib/db'

let db: CharlaDB
let n = 0

beforeEach(async () => {
  db = new CharlaDB(`backup-${n++}`)
  await db.open()
})

afterEach(async () => {
  await db.delete()
})

const state = (lang: string, itemId: string, lastSeen: string, r: number): ItemState => ({
  lang,
  itemId,
  skill: 'listening',
  rating: { r, rd: 100 },
  fsrs: {},
  supportLevel: 0,
  lapses: 0,
  lastSeen,
})

describe('backup', () => {
  it('round-trips everything through JSON (replace)', async () => {
    await switchLanguage(db, 'es-419')
    await switchLanguage(db, 'it')
    await db.itemStates.put(state('it', 'x', '2026-11-02', 1100))
    await db.attempts.add({ ts: 't1', lang: 'it', itemId: 'x', exercise: 'repeat', skill: 'speaking', outcome: 1, selfGraded: true, latencyMs: 5, supportUsed: 0 })
    const json = JSON.parse(JSON.stringify(await exportBackup(db)))

    const other = new CharlaDB(`backup-target-${n++}`)
    await other.itemStates.put(state('de', 'old', '2026-01-01', 1))
    await importBackup(other, json, 'replace')
    expect((await other.profiles.toArray()).map((p) => p.lang).sort()).toEqual(['es-419', 'it'])
    expect(await other.itemStates.count()).toBe(1)
    expect(await other.attempts.count()).toBe(1)
    expect((await other.settings.get('global'))!.activeLang).toBe('it')
    await other.delete()
  })

  it('merge keeps the most recently seen copy of each item and skips duplicate attempts', async () => {
    await db.itemStates.bulkPut([state('it', 'a', '2026-11-10', 1200), state('it', 'b', '2026-11-01', 900)])
    await db.attempts.add({ ts: 't1', lang: 'it', itemId: 'a', exercise: 'repeat', skill: 'speaking', outcome: 1, selfGraded: false, latencyMs: 5, supportUsed: 0 })
    const backup = await exportBackup(db)
    backup.itemStates = [state('it', 'a', '2026-11-05', 1), state('it', 'b', '2026-11-20', 1500), state('de', 'c', '2026-11-20', 800)]
    backup.attempts.push({ ts: 't2', lang: 'de', itemId: 'c', exercise: 'repeat', skill: 'speaking', outcome: 0, selfGraded: false, latencyMs: 5, supportUsed: 0 })

    await importBackup(db, backup, 'merge')
    expect((await db.itemStates.get(['it', 'a', 'listening']))!.rating.r).toBe(1200) // local newer
    expect((await db.itemStates.get(['it', 'b', 'listening']))!.rating.r).toBe(1500) // backup newer
    expect(await db.itemStates.get(['de', 'c', 'listening'])).toBeDefined()
    expect(await db.attempts.count()).toBe(2)
  })

  it('rejects files that are not backups, or come from a newer schema', () => {
    expect(() => validateBackup({ hello: 1 })).toThrow(/not a Charla backup/)
    expect(() => validateBackup({ app: 'charla', schemaVersion: 99, profiles: [], itemStates: [], attempts: [] })).toThrow(/newer version/)
    expect(() => validateBackup({ app: 'charla', schemaVersion: 1, profiles: [] })).toThrow(/itemStates/)
  })
})
