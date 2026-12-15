// Numbers for the Progress dashboard (SPEC §5.5). Pure: takes one language's rows, returns summaries.
import type { Attempt, ItemState, Rating, Skill } from '../db'
import { PASS } from './srs'
import { cefrOf } from './rating'

const DAY = 86_400_000

export interface Dashboard {
  dueToday: number
  tracked: number
  /** answers, accuracy and minutes over the last 7 days, per skill */
  week: Partial<Record<Skill, { n: number; correct: number }>>
  minutesWeek: number
  /** units with the lowest average score over the last 30 days (at least 5 answers) */
  weakUnits: { unitId: string; avg: number; n: number }[]
  /** item-skills forgotten most often */
  lapses: ItemState[]
}

/** End of the local day, as ISO: everything due before it counts as "due today". */
export function endOfDay(now: Date): string {
  const d = new Date(now)
  d.setHours(23, 59, 59, 999)
  return d.toISOString()
}

export function dashboard(states: ItemState[], attempts: Attempt[], unitOf: (itemId: string) => string | undefined, now = new Date()): Dashboard {
  const eod = endOfDay(now)
  const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString()
  const monthAgo = new Date(now.getTime() - 30 * DAY).toISOString()
  const week: Dashboard['week'] = {}
  const units = new Map<string, { sum: number; n: number }>()
  let minutes = 0
  for (const a of attempts) {
    if (a.ts >= weekAgo) {
      const w = (week[a.skill] ??= { n: 0, correct: 0 })
      w.n++
      if (a.outcome >= PASS) w.correct++
      minutes += Math.min(a.latencyMs, 120_000) / 60_000 // a long pause isn't study time
    }
    const unit = a.ts >= monthAgo ? unitOf(a.itemId) : undefined
    if (unit) {
      const u = units.get(unit) ?? { sum: 0, n: 0 }
      u.sum += a.outcome
      u.n++
      units.set(unit, u)
    }
  }
  return {
    dueToday: states.filter((s) => s.due <= eod).length,
    tracked: states.length,
    week,
    minutesWeek: Math.round(minutes),
    weakUnits: [...units]
      .filter(([, u]) => u.n >= 5)
      .map(([unitId, u]) => ({ unitId, avg: u.sum / u.n, n: u.n }))
      .sort((a, b) => a.avg - b.avg)
      .slice(0, 3),
    lapses: states
      .filter((s) => s.lapses > 0)
      .sort((a, b) => b.lapses - a.lapses)
      .slice(0, 5),
  }
}

/** One overall level for a language: listening and speaking, the conversation skills. */
export const overallLevel = (abilities: Record<Skill, Rating>) => cefrOf((abilities.listening.r + abilities.speaking.r) / 2)
