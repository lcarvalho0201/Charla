import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CharlaDB, getSettings, resetLanguage, switchLanguage, type ItemState } from '../src/lib/db'

let db: CharlaDB
let n = 0

beforeEach(async () => {
  db = new CharlaDB(`test-${n++}`)
  await db.open()
})

afterEach(async () => {
  await db.delete()
})

function item(lang: string, itemId: string, r = 1000): ItemState {
  return {
    lang,
    itemId,
    skill: 'speaking',
    rating: { r, rd: 200 },
    fsrs: {} as ItemState['fsrs'],
    due: '2026-11-02T00:00:00.000Z',
    supportLevel: 0,
    run: 0,
    lapses: 0,
    lastSeen: '2026-11-01T00:00:00.000Z',
  }
}

describe('per-language progress (SPEC §1.1)', () => {
  it('creates a profile on first switch and keeps it on later switches', async () => {
    const it1 = await switchLanguage(db, 'it')
    await db.profiles.update('it', { 'abilities.speaking.r': 1234 } as never)
    await switchLanguage(db, 'de')
    const it2 = await switchLanguage(db, 'it')
    expect(it2.createdAt).toBe(it1.createdAt)
    expect(it2.abilities.speaking.r).toBe(1234)
    expect((await getSettings(db)).activeLang).toBe('it')
    expect(await db.profiles.count()).toBe(2)
  })

  it('new language starts from defaults, unaffected by another language', async () => {
    await switchLanguage(db, 'it')
    await db.profiles.update('it', { 'abilities.listening.r': 1500 } as never)
    const de = await switchLanguage(db, 'de')
    expect(de.abilities.listening.r).toBe(1000)
  })

  it('same item id in two languages is stored separately', async () => {
    await db.itemStates.bulkPut([item('it', 'ciao', 900), item('de', 'ciao', 1300)])
    expect((await db.itemStates.get(['it', 'ciao', 'speaking']))!.rating.r).toBe(900)
    expect((await db.itemStates.get(['de', 'ciao', 'speaking']))!.rating.r).toBe(1300)
  })

  it('resetting one language leaves the others untouched', async () => {
    await switchLanguage(db, 'it')
    await switchLanguage(db, 'de')
    await db.itemStates.bulkPut([item('it', 'a'), item('de', 'b')])
    await db.attempts.bulkAdd([
      { ts: '1', lang: 'it', itemId: 'a', exercise: 'repeat', skill: 'speaking', outcome: 1, selfGraded: false, latencyMs: 1, supportUsed: 0 },
      { ts: '2', lang: 'de', itemId: 'b', exercise: 'repeat', skill: 'speaking', outcome: 0, selfGraded: false, latencyMs: 1, supportUsed: 0 },
    ])
    await resetLanguage(db, 'de')
    expect(await db.profiles.get('de')).toBeUndefined()
    expect(await db.profiles.get('it')).toBeDefined()
    expect(await db.itemStates.where('lang').equals('it').count()).toBe(1)
    expect(await db.itemStates.where('lang').equals('de').count()).toBe(0)
    expect((await db.attempts.toArray()).map((a) => a.lang)).toEqual(['it'])
  })
})
