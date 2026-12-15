import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Rating } from 'ts-fsrs'
import { CharlaDB, SKILLS, type ItemState, type Rating as Elo, type Skill, switchLanguage } from '../src/lib/db'
import { Placement } from '../src/lib/adaptive/placement'
import { cefrOf, expected, kFactor, ladder, update } from '../src/lib/adaptive/rating'
import { applyPlacement, recordAttempt, recorded } from '../src/lib/adaptive/record'
import { gradeFor, review } from '../src/lib/adaptive/srs'
import type { Exercise, Learner } from '../src/lib/lesson/exercises'
import { seeded } from '../src/lib/lesson/rng'
import { REVIEW_CAP, SessionQueue, exerciseFor, planReserve, planSession, skillMix } from '../src/lib/lesson/session'
import type { Item } from '../src/lib/pack'
import { ctx, item, outside, pack, unit } from './fixture'

const NOW = new Date('2026-12-14T12:00:00Z')
const abilities = (r: Partial<Record<Skill, number>> = {}): Record<Skill, Elo> =>
  Object.fromEntries(SKILLS.map((s) => [s, { r: r[s] ?? 1000, rd: 100 }])) as Record<Skill, Elo>

describe('Elo ratings', () => {
  it('predicts 50% at equal ratings, and support makes items easier', () => {
    expect(expected(1000, 1000)).toBeCloseTo(0.5)
    expect(expected(1000, 1400)).toBeCloseTo(1 / 11)
    expect(expected(1000, 1000, 2)).toBeGreaterThan(expected(1000, 1000, 1))
  })

  it('moves skill and item in opposite directions, by K·(outcome − p)', () => {
    const skill = { r: 1000, rd: 350 }
    const u = update(skill, { r: 1000, rd: 350 }, 1)
    expect(u.skill.r).toBeCloseTo(1000 + 64 * 0.5)
    expect(u.item.r).toBeCloseTo(1000 - 64 * 0.5)
    expect(update(skill, { r: 1000, rd: 350 }, 0).skill.r).toBeLessThan(1000)
    // partial credit at p = 0.5 barely moves it
    expect(Math.abs(update(skill, { r: 1000, rd: 350 }, 0.5).skill.r - 1000)).toBeLessThan(1)
  })

  it('K shrinks as uncertainty shrinks', () => {
    expect(kFactor(350)).toBe(64)
    expect(kFactor(50)).toBe(16)
    let r = { r: 1000, rd: 350 }
    for (let i = 0; i < 30; i++) r = update(r, { r: 1000, rd: 200 }, 1).skill
    expect(r.rd).toBe(50)
  })

  it('a pass with support counts for less than an unaided pass', () => {
    const plain = update({ r: 1000, rd: 200 }, { r: 1000, rd: 200 }, 1, 0)
    const helped = update({ r: 1000, rd: 200 }, { r: 1000, rd: 200 }, 1, 2)
    expect(helped.skill.r).toBeLessThan(plain.skill.r)
  })

  it('maps ratings to CEFR bands matching the pack difficulty', () => {
    expect([700, 970, 1245, 1520, 1850].map(cefrOf)).toEqual(['A1', 'A2', 'B1', 'B2', 'C1'])
    expect(cefrOf(400)).toBe('A1')
    expect(cefrOf(2400)).toBe('C1')
  })
})

describe('support ladder', () => {
  it('two fails step up, three passes step down, mixed results reset the run', () => {
    let s = { level: 0 as const as 0 | 1 | 2 | 3, run: 0 }
    s = ladder(s.level, s.run, false)
    expect(s).toEqual({ level: 0, run: -1 })
    s = ladder(s.level, s.run, false)
    expect(s).toEqual({ level: 1, run: 0 })
    s = ladder(s.level, s.run, true)
    s = ladder(s.level, s.run, false) // run broken
    expect(s).toEqual({ level: 1, run: -1 })
    s = ladder(s.level, s.run, true)
    s = ladder(s.level, s.run, true)
    expect(s.level).toBe(1)
    s = ladder(s.level, s.run, true)
    expect(s).toEqual({ level: 0, run: 0 })
  })

  it('stays within 0–3', () => {
    expect(ladder(3, -1, false).level).toBe(3)
    expect(ladder(0, 2, true)).toEqual({ level: 0, run: 3 })
  })
})

describe('FSRS', () => {
  it('maps outcomes to grades: fail, partial, pass, fast unaided pass', () => {
    expect(gradeFor(0.3, 'listening', 3000, 0)).toBe(Rating.Again)
    expect(gradeFor(0.7, 'listening', 3000, 0)).toBe(Rating.Hard)
    expect(gradeFor(1, 'listening', 30_000, 0)).toBe(Rating.Good)
    expect(gradeFor(1, 'listening', 3000, 1)).toBe(Rating.Good)
    expect(gradeFor(1, 'listening', 3000, 0)).toBe(Rating.Easy)
  })

  it('schedules from JSON-safe cards; Again comes back the same day, Good days later', async () => {
    const good = await review(null, Rating.Good, NOW)
    expect(typeof good.dueAt).toBe('string')
    expect(JSON.parse(JSON.stringify(good))).toEqual(good)
    expect(Date.parse(good.dueAt) - NOW.getTime()).toBeGreaterThan(86_400_000)
    const again = await review(good, Rating.Again, new Date(good.dueAt))
    expect(again.lapses).toBe(1)
    expect(Date.parse(again.dueAt) - Date.parse(good.dueAt)).toBeLessThan(86_400_000)
  })
})

describe('recording an attempt', () => {
  let db: CharlaDB
  let n = 0
  beforeEach(async () => {
    db = new CharlaDB(`adaptive-${n++}`)
    await db.open()
    await switchLanguage(db, 'es-419')
    await switchLanguage(db, 'it')
  })
  afterEach(() => db.delete())

  const attempt = (outcome: number, extra: object = {}) => ({
    lang: 'es-419',
    itemId: 'chunk:para-llevar',
    exercise: 'listen-comprehension',
    skill: 'listening' as const,
    outcome,
    selfGraded: false,
    latencyMs: 4000,
    supportUsed: 0,
    difficulty: 900,
    assist: 0 as const,
    ...extra,
  })

  it('logs the attempt, moves the skill rating, creates the item state with a due date', async () => {
    const s = await recordAttempt(db, attempt(1), NOW)
    const p = await db.profiles.get('es-419')
    expect(p!.abilities.listening.r).toBeGreaterThan(1000)
    expect(p!.abilities.speaking.r).toBe(1000)
    expect(s.rating.r).toBeLessThan(900)
    expect(Date.parse(s.due)).toBeGreaterThan(NOW.getTime())
    expect(await db.attempts.count()).toBe(1)
    // other languages untouched
    expect((await db.profiles.get('it'))!.abilities.listening.r).toBe(1000)
  })

  it('placement seeds ratings and files lower units as known reviews, keeping studied items', async () => {
    await recordAttempt(db, attempt(0), NOW) // studied before the test: must survive
    const studied = (await db.itemStates.get(['es-419', 'chunk:para-llevar', 'listening']))!
    const result = { abilities: { listening: { r: 1100, rd: 120 } }, levels: { listening: 'A2' as const }, level: 'A2' as const }
    expect(await applyPlacement(db, 'es-419', result, pack, NOW)).toBe(1) // the A1 unit
    const p = (await db.profiles.get('es-419'))!
    expect(p.placementDone).toBe(true)
    expect(p.placement?.level).toBe('A2')
    expect(p.abilities.listening.r).toBe(1100)
    const states = await db.itemStates.where('lang').equals('es-419').toArray()
    expect(states.length).toBe(unit.itemIds.length * 2) // listening + speaking per item
    expect(await db.itemStates.get(['es-419', 'chunk:para-llevar', 'listening'])).toEqual(studied)
    const dues = states.filter((s) => !(s.itemId === studied.itemId && s.skill === studied.skill)).map((s) => Date.parse(s.due))
    expect(Math.min(...dues)).toBeGreaterThan(NOW.getTime() + 86_400_000) // not due right away
    expect(new Set(dues).size).toBeGreaterThan(10) // spread out
    expect((await db.itemStates.where('lang').equals('it').count())).toBe(0)
  })

  it('survives a JSON backup round trip: ratings, FSRS cards and due index intact, reviews continue', async () => {
    const { exportBackup, importBackup } = await import('../src/lib/backup')
    await recordAttempt(db, attempt(1), NOW)
    const json = JSON.parse(JSON.stringify(await exportBackup(db)))
    const fresh = new CharlaDB(`adaptive-restore-${n++}`)
    await importBackup(fresh, json, 'replace')
    const restored = (await fresh.itemStates.get(['es-419', 'chunk:para-llevar', 'listening']))!
    expect(restored).toEqual(await db.itemStates.get(['es-419', 'chunk:para-llevar', 'listening']))
    expect((await fresh.profiles.get('es-419'))!.abilities.listening.r).toBeGreaterThan(1000)
    const later = new Date(restored.due)
    expect(await fresh.itemStates.where('[lang+due]').between(['es-419', ''], ['es-419', later.toISOString()], true, true).count()).toBe(1)
    const next = await recordAttempt(fresh, attempt(1), later)
    expect(next.fsrs.reps).toBe(2)
    await fresh.delete()
  })

  it('counts lapses, climbs the support ladder, and keeps answers in order', async () => {
    recordAttempt(db, attempt(1), NOW)
    recordAttempt(db, attempt(0), new Date(NOW.getTime() + 1000))
    recordAttempt(db, attempt(0), new Date(NOW.getTime() + 2000))
    await recorded()
    const s = (await db.itemStates.get(['es-419', 'chunk:para-llevar', 'listening']))!
    expect(s.lapses).toBe(1) // the first miss forgets a learned item; the second is still relearning
    expect(s.supportLevel).toBe(1)
    expect(await db.attempts.count()).toBe(3)
    expect(await db.itemStates.where('[lang+due]').between(['es-419', ''], ['es-419', '￿']).count()).toBe(1)
  })
})

describe('placement', () => {
  // items spread from 700 to 1850
  const pool: Item[] = Array.from({ length: 120 }, (_, i) =>
    item(`sentence:p${i}`, 'sentence', 'Una frase de prueba corta.', 'A test sentence.', { difficulty: 700 + i * 10 }),
  )

  function simulate(trueLevel: number, seed: number) {
    const rng = seeded(seed)
    const test = new Placement(pool, rng)
    let q
    while ((q = test.next())) {
      const p = expected(trueLevel, q.item.difficulty)
      const right = q.skill === 'listening' ? rng() < 0.25 + 0.75 * p : rng() < p
      test.answer(right ? 1 : 0)
    }
    return { test, result: test.result() }
  }

  it('asks 12 listening then 4 speaking questions, never repeating one', () => {
    const rng = seeded(1)
    const test = new Placement(pool, rng)
    const seen: string[] = []
    let q
    while ((q = test.next())) {
      seen.push(`${q.skill}:${q.item.id}`)
      test.answer(1)
    }
    expect(seen).toHaveLength(Placement.total)
    expect(seen.slice(0, 12).every((s) => s.startsWith('listening'))).toBe(true)
    expect(new Set(seen.map((s) => s.split(':').slice(1).join(':'))).size).toBe(seen.length)
  })

  it('lands near the true level for a strong and a weak learner', () => {
    const errs = { strong: 0, weak: 0 }
    for (let seed = 1; seed <= 20; seed++) {
      errs.strong += Math.abs(simulate(1450, seed).result.abilities.listening!.r - 1450)
      errs.weak += Math.abs(simulate(800, seed).result.abilities.listening!.r - 800)
    }
    expect(errs.strong / 20).toBeLessThan(150)
    expect(errs.weak / 20).toBeLessThan(150)
    expect(simulate(1450, 3).result.levels.listening).toMatch(/B1|B2/)
  })

  it('all correct climbs, all wrong falls', () => {
    const climb = new Placement(pool, seeded(2))
    const fall = new Placement(pool, seeded(2))
    while (climb.next()) climb.answer(1)
    while (fall.next()) fall.answer(0)
    expect(climb.result().abilities.listening!.r).toBeGreaterThan(1500)
    expect(fall.result().abilities.listening!.r).toBe(600) // floor: below A1 there's nothing to measure
    expect(fall.result().level).toBe('A1')
  })
})

describe('adaptive planning', () => {
  const learner = (states: ItemState[] = [], r: Partial<Record<Skill, number>> = {}): Learner => ({
    abilities: abilities(r),
    states: new Map(states.map((s) => [`${s.itemId}|${s.skill}`, s])),
    now: NOW,
  })
  const state = (itemId: string, skill: Skill, due: string, extra: Partial<ItemState> = {}): ItemState => ({
    lang: 'es-419',
    itemId,
    skill,
    rating: { r: 800, rd: 200 },
    fsrs: {} as ItemState['fsrs'],
    due,
    supportLevel: 0,
    run: 0,
    lapses: 0,
    lastSeen: '2026-12-01T00:00:00Z',
    ...extra,
  })

  it('shifts the mix toward the weakest skill, by at most 10 points', () => {
    const base = skillMix()
    const shifted = skillMix(abilities({ listening: 800, speaking: 1100, reading: 1300 }))
    const sum = (m: Record<string, number>, keys: string[]) => keys.reduce((a, k) => a + m[k], 0)
    const listening = ['listen', 'pickWords', 'minimalPair', 'response']
    expect(sum(shifted, listening) - sum(base, listening)).toBeCloseTo(0.1)
    expect(sum(base, ['tapMeaning']) - sum(shifted, ['tapMeaning'])).toBeCloseTo(0.1)
    expect(sum(shifted, Object.keys(base))).toBeCloseTo(sum(base, Object.keys(base)))
  })

  it('puts due reviews first in line, capped at 60%, from any unit, with their support level', () => {
    const due = [
      ...['sentence:1', 'sentence:2', 'sentence:3', 'sentence:4', 'chunk:con-todo', 'chunk:la-cuenta', 'chunk:algo-mas', 'filler:este'].map((id) =>
        state(id, 'listening', '2026-12-10T00:00:00Z', { supportLevel: 2 }),
      ),
      ...['chunk:para-llevar', 'chunk:que-me-recomienda', 'sentence:5', 'sentence:6'].map((id) => state(id, 'reading', '2026-12-12T00:00:00Z')),
      state(outside.id, 'speaking', '2026-12-13T00:00:00Z'), // another unit's item
      state('d1:n1', 'speaking', '2026-12-13T00:00:00Z'), // a dialogue turn
      state('sentence:1', 'speaking', '2027-01-30T00:00:00Z'), // not due
    ]
    const plan = planSession(ctx(4, { learner: learner(due) }), 20)
    const reviews = plan.filter((e) => e.review)
    expect(reviews.length).toBe(Math.floor(20 * REVIEW_CAP))
    expect(reviews.filter((e) => e.skill === 'listening').every((e) => e.assist === 2)).toBe(true)
    expect(reviews.some((e) => e.itemId === 'sentence:1' && e.skill === 'speaking')).toBe(false)
    // the same item-skill isn't practised twice as new material
    const keys = plan.filter((e) => !e.review).map((e) => `${e.itemId}|${e.skill}`)
    for (const r of reviews) expect(keys).not.toContain(`${r.itemId}|${r.skill}`)
  })

  it('builds review tasks for items, other units and dialogue turns', () => {
    const c = ctx(3)
    expect(exerciseFor(c, 'chunk:para-llevar', 'speaking')?.type).toBe('answer-aloud')
    expect(exerciseFor(c, outside.id, 'speaking')?.type).toBe('repeat')
    expect(exerciseFor(c, 'chunk:para-llevar', 'vocab')?.type).toBe('type-recall')
    expect(exerciseFor(c, 'd2:n1', 'listening')?.type).toBe('choose-response')
    expect(exerciseFor(c, 'd2:n1', 'speaking')?.type).toBe('roleplay-turn')
    expect(exerciseFor(c, 't1', 'reading')).toBeNull()
  })

  it('prefers unseen items near 80% predicted success; recently seen ones wait', () => {
    const seen = ['sentence:1', 'sentence:2', 'sentence:3', 'sentence:4', 'sentence:5'].map((id) =>
      state(id, 'listening', '2027-02-01T00:00:00Z'),
    )
    const plan = planSession(ctx(9, { learner: learner(seen) }), 20)
    const listen = plan.filter((e) => e.type === 'listen-comprehension' && !e.challenge)
    expect(listen.length).toBeGreaterThan(0)
    expect(listen.every((e) => !seen.some((s) => s.itemId === e.itemId))).toBe(true)
    expect(plan.every((e) => e.type.startsWith('read') || typeof e.p === 'number')).toBe(true)
  })
})

describe('target-rate controller', () => {
  // one native sentence well above the learner's listening level: the "harder" reserve
  const hard = item('sentence:hard', 'sentence', 'Pues la neta no sé qué onda con lo que me contaste ayer.', 'Honestly I do not know what is up with what you told me yesterday.', { difficulty: 1500 })
  const c = ctx(6, {
    pack: { ...pack, items: new Map([...pack.items, [hard.id, hard]]) },
    learner: { abilities: abilities(), states: new Map(), now: NOW },
  })
  const fresh = () => {
    const plan = planSession(c, 24)
    return new SessionQueue(plan, seeded(1), planReserve(c, plan))
  }

  it('steps up after 8 straight passes with a harder real-speed clip', () => {
    const q = fresh()
    for (let i = 0; i < 8; i++) q.answer(1)
    expect(q.adjusted).toBe('up')
    const next = q.current as Exercise & { challenge?: boolean }
    expect(next.type).toBe('listen-comprehension')
    expect(next.challenge).toBe(true)
    expect(next.itemId).toBe('sentence:hard')
    q.answer(1)
    expect(q.adjusted).toBeNull() // cooldown
  })

  it('eases off after a run of misses by swapping the next task, keeping the length', () => {
    const plan = planSession(c, 24)
    const reserve = planReserve(c, plan)
    const easiest = reserve.easier[0].key
    const q = new SessionQueue(plan, seeded(1), reserve)
    // mostly misses; retries get queued, then the controller swaps in an easier task
    for (let i = 0; i < 7; i++) q.answer(i % 3 === 0 ? 1 : 0)
    const before = q.items.length
    q.answer(0)
    expect(q.adjusted).toBe('down')
    expect(q.items.length).toBeLessThanOrEqual(before + 1) // swapped, not added (a retry may be)
    // the first upcoming task that isn't a retry or a text is now the easiest reserve task
    expect(q.items.slice(q.pos).some((e) => e.key === easiest)).toBe(true)
  })

  it('leaves a session in the 70–90% band alone', () => {
    const q = fresh()
    const outcomes = [1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1]
    for (const o of outcomes) {
      q.answer(o)
      expect(q.adjusted).toBeNull()
    }
  })
})


describe('progress dashboard', () => {
  const st = (itemId: string, due: string, lapses = 0): ItemState => ({
    lang: 'es-419', itemId, skill: 'listening', rating: { r: 900, rd: 200 }, fsrs: {} as ItemState['fsrs'], due, supportLevel: 0, run: 0, lapses, lastSeen: '2026-12-01T00:00:00Z',
  })
  const at = (itemId: string, ts: string, outcome: number, skill: Skill = 'listening') => ({
    lang: 'es-419', itemId, exercise: 'x', skill, outcome, selfGraded: false, latencyMs: 30_000, supportUsed: 0, ts,
  })

  it('counts due today, this week by skill, minutes, weakest units and lapses', async () => {
    const { dashboard, overallLevel } = await import('../src/lib/adaptive/stats')
    const states = [st('a', '2026-12-14T08:00:00Z', 3), st('b', '2026-12-14T20:00:00Z', 1), st('c', '2027-01-20T00:00:00Z')]
    const attempts = [
      ...Array.from({ length: 6 }, (_, i) => at('a', '2026-12-13T10:00:00Z', i < 2 ? 1 : 0)), // unit u1: 33%
      ...Array.from({ length: 5 }, () => at('d1:n1', '2026-12-12T10:00:00Z', 1, 'speaking')), // unit u2 via dialogue: 100%
      at('c', '2026-10-01T10:00:00Z', 0), // too old for both
    ]
    const unitOf = (id: string) => ({ a: 'u1', c: 'u1', d1: 'u2' })[id.split(':')[0]]
    const d = dashboard(states, attempts, unitOf, new Date('2026-12-14T12:00:00'))
    expect(d.dueToday).toBe(2)
    expect(d.tracked).toBe(3)
    expect(d.week.listening).toEqual({ n: 6, correct: 2 })
    expect(d.week.speaking).toEqual({ n: 5, correct: 5 })
    expect(d.minutesWeek).toBe(Math.round(11 * 0.5))
    expect(d.weakUnits.map((u) => u.unitId)).toEqual(['u1', 'u2'])
    expect(d.lapses.map((s) => s.itemId)).toEqual(['a', 'b'])
    expect(overallLevel(abilities({ listening: 1300, speaking: 1100 }))).toBe('B1')
  })
})
