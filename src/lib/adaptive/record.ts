// What happens after every answer (SPEC §5.3): log the attempt, move the skill and item ratings, step the
// support ladder, and schedule the next FSRS review. All rows are keyed by language.
import { Rating as Grade } from 'ts-fsrs'
import type { Attempt, CharlaDB, ItemState } from '../db'
import type { Pack } from '../pack'
import type { PlacementResult } from './placement'
import { CEFR, type SupportLevel, ladder, update } from './rating'
import { PASS, gradeFor, review } from './srs'

export interface AttemptInput extends Omit<Attempt, 'id' | 'ts'> {
  /** starting difficulty if the item has no rating yet (the pack's `difficulty`) */
  difficulty: number
  /** support level the task was shown with (slower audio, hints, text) */
  assist: SupportLevel
}

// Answers are recorded one after another, so a quick answer can't overwrite the previous one's rating.
let chain: Promise<unknown> = Promise.resolve()

/** Resolves once every answer so far is saved (call before ending a session). */
export const recorded = () => chain

/** Returns the updated item state. */
export function recordAttempt(db: CharlaDB, input: AttemptInput, now = new Date()): Promise<ItemState> {
  const run = chain.then(() => record(db, input, now))
  chain = run.catch(() => {})
  return run
}

async function record(db: CharlaDB, input: AttemptInput, now: Date): Promise<ItemState> {
  const { difficulty, assist, ...attempt } = input
  const { lang, itemId, skill, outcome } = attempt
  const [profile, prev] = await Promise.all([db.profiles.get(lang), db.itemStates.get([lang, itemId, skill])])

  // Help shown up front and help asked for both make the item easier: a pass with help says less.
  const support = Math.min(3, assist + (attempt.supportUsed > 0 ? 1 : 0))
  const itemRating = prev?.rating ?? { r: difficulty, rd: 200 }
  const ability = profile?.abilities[skill] ?? { r: 1000, rd: 350 }
  const moved = update(ability, itemRating, outcome, support)

  const passed = outcome >= PASS
  const step = ladder(prev?.supportLevel ?? 0, prev?.run ?? 0, passed)
  const card = await review(prev?.fsrs ?? null, gradeFor(outcome, skill, attempt.latencyMs, support), now)
  const state: ItemState = {
    lang,
    itemId,
    skill,
    rating: moved.item,
    fsrs: card,
    due: card.dueAt,
    supportLevel: step.level,
    run: step.run,
    lapses: card.lapses, // FSRS counts forgetting a learned item, not misses while still learning it
    lastSeen: now.toISOString(),
  }

  await db.transaction('rw', db.profiles, db.itemStates, db.attempts, async () => {
    await db.attempts.add({ ...attempt, ts: now.toISOString() })
    await db.itemStates.put(state)
    const p = await db.profiles.get(lang) // fresh copy: other fields may have changed meanwhile
    if (p) await db.profiles.put({ ...p, abilities: { ...p.abilities, [skill]: moved.skill } })
  })
  return state
}

/**
 * Save a placement result: seed the skill ratings, and mark units below the placed level as skippable.
 * Their items join the review pool as known (first review in a couple of weeks), unless already studied.
 */
export async function applyPlacement(db: CharlaDB, lang: string, result: PlacementResult, pack: Pack, now = new Date()): Promise<number> {
  const below = pack.units.filter((u) => CEFR.indexOf(u.cefr as never) < CEFR.indexOf(result.level))
  const known = await review(null, Grade.Easy, now)
  const states: ItemState[] = []
  // Spread the first reviews over three weeks so they don't all fall due on one day.
  const day = 86_400_000
  let n = 0
  for (const id of new Set(below.flatMap((u) => u.itemIds))) {
    const item = pack.items.get(id)
    if (!item?.audio?.length) continue
    for (const skill of ['listening', 'speaking'] as const) {
      const dueAt = new Date(Date.parse(known.dueAt) + (n++ % 21) * day).toISOString()
      const fsrs = { ...known, dueAt }
      states.push({ lang, itemId: id, skill, rating: { r: item.difficulty, rd: 200 }, fsrs, due: dueAt, supportLevel: 0, run: 0, lapses: 0, lastSeen: now.toISOString() })
    }
  }
  await db.transaction('rw', db.profiles, db.itemStates, async () => {
    const p = await db.profiles.get(lang)
    if (p) {
      await db.profiles.put({
        ...p,
        abilities: { ...p.abilities, ...result.abilities },
        placementDone: true,
        placement: { at: now.toISOString(), level: result.level, levels: result.levels },
      })
    }
    const existing = new Set((await db.itemStates.where('lang').equals(lang).toArray()).map((s) => `${s.itemId}|${s.skill}`))
    await db.itemStates.bulkPut(states.filter((s) => !existing.has(`${s.itemId}|${s.skill}`)))
  })
  return below.length
}
