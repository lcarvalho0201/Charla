// FSRS review scheduling per item-skill (SPEC §5.3), via ts-fsrs. Cards are stored with ISO date strings so
// they survive the JSON backup unchanged.
import { DefaultScheduler, Rating, type Grade } from 'ts-fsrs'
import type { Skill } from '../db'

export const PASS = 0.6 // below this an attempt is a fail (matches the session queue)
export const GOOD = 0.85 // at or above this it's a clean pass

/** What we keep per card: everything FSRS needs, dates as strings. */
export interface StoredCard {
  cardId: string | number
  stability: number
  stabilityFast: number
  difficulty: number
  state: number
  scheduleStatus: string
  dueAt: string
  lastReviewAt: string | null
  reps: number
  lapses: number
  scheduledDays: number
  learningStep: number
}

// Answers faster than this, with no support, count as Easy.
const FAST_MS: Record<Skill, number> = { speaking: 15_000, listening: 10_000, reading: 8_000, vocab: 10_000, grammar: 10_000 }

/** fail → Again, partial → Hard, pass → Good, fast unaided pass → Easy. */
export function gradeFor(outcome: number, skill: Skill, latencyMs: number, supportUsed: number): Grade {
  if (outcome < PASS) return Rating.Again
  if (outcome < GOOD) return Rating.Hard
  return supportUsed === 0 && latencyMs < FAST_MS[skill] ? Rating.Easy : Rating.Good
}

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler>>
let scheduler: Promise<Scheduler> | null = null
const get = () => (scheduler ??= DefaultScheduler())

const store = (c: Record<string, unknown> & { dueAt: Date; lastReviewAt: Date | null }): StoredCard =>
  ({ ...c, dueAt: c.dueAt.toISOString(), lastReviewAt: c.lastReviewAt?.toISOString() ?? null }) as unknown as StoredCard

/** Schedule the next review after an answer. `card` is null the first time an item-skill is seen. */
export async function review(card: StoredCard | null, grade: Grade, now = new Date()): Promise<StoredCard> {
  const s = await get()
  const current = card
    ? { ...card, dueAt: new Date(card.dueAt), lastReviewAt: card.lastReviewAt ? new Date(card.lastReviewAt) : null }
    : s.newCard({ now })
  return store(s.review({ card: current as never, grade, now }).card as never)
}

/** Chance of remembering it now (0–1). New cards count as 0. */
export async function retrievability(card: StoredCard, now = new Date()): Promise<number> {
  if (!card.lastReviewAt) return 0
  const s = await get()
  const days = Math.max(0, (now.getTime() - Date.parse(card.lastReviewAt)) / 86_400_000)
  return s.model.forgettingCurve(card as never, days)
}

export const isDue = (card: StoredCard, now = new Date()) => Date.parse(card.dueAt) <= now.getTime()
