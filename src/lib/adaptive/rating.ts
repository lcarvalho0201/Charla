// Elo / Glicko-lite ratings and the support ladder (SPEC §5.3). Pure functions, no storage.
// Skill ratings (the learner) and item ratings (how hard an item is for this learner, per skill) live on
// the same scale as the pack's `difficulty` (A1 ≈ 700 … C1 ≈ 1850).
import type { Rating } from '../db'

/** Each support level (slower audio, hints, text shown) makes an item this much easier. */
export const SUPPORT_BONUS = 80
const RD_MIN = 50
const RD_DECAY = 0.92 // per attempt: uncertainty shrinks as evidence comes in

/** Predicted chance of success: p = 1 / (1 + 10^((d − r)/400)), with support lowering d. */
export function expected(r: number, d: number, support = 0): number {
  return 1 / (1 + 10 ** ((d - support * SUPPORT_BONUS - r) / 400))
}

/** K shrinks with uncertainty: 64 for a brand-new rating (rd 350), 16 once it has settled. */
export const kFactor = (rd: number) => 16 + 48 * Math.min(1, Math.max(0, (rd - RD_MIN) / 300))

/**
 * One attempt updates both sides: the learner's skill rating moves by K·(outcome − p), and the item's
 * rating moves the other way (an item you failed becomes "harder for you").
 */
export function update(skill: Rating, item: Rating, outcome: number, support = 0): { skill: Rating; item: Rating; p: number } {
  const p = expected(skill.r, item.r, support)
  const surprise = outcome - p
  return {
    p,
    skill: { r: skill.r + kFactor(skill.rd) * surprise, rd: Math.max(RD_MIN, skill.rd * RD_DECAY) },
    item: { r: item.r - kFactor(item.rd) * surprise, rd: Math.max(RD_MIN, item.rd * RD_DECAY) },
  }
}

export type SupportLevel = 0 | 1 | 2 | 3

/**
 * Support ladder per item: 0 none → 1 slower audio → 2 hints / first letters → 3 text + translation.
 * `run` counts consecutive passes (> 0) or fails (< 0). Two fails in a row step up; three passes step down.
 */
export function ladder(level: SupportLevel, run: number, passed: boolean): { level: SupportLevel; run: number } {
  const next = passed ? Math.max(0, run) + 1 : Math.min(0, run) - 1
  if (next <= -2 && level < 3) return { level: (level + 1) as SupportLevel, run: 0 }
  if (next >= 3 && level > 0) return { level: (level - 1) as SupportLevel, run: 0 }
  return { level, run: next }
}

/** Rough CEFR level for a rating, using the pack's difficulty bands (A1 ≈ 700, A2 ≈ 970, B1 ≈ 1245, B2 ≈ 1520, C1 ≈ 1850). */
export const CEFR = ['A1', 'A2', 'B1', 'B2', 'C1'] as const
export type Cefr = (typeof CEFR)[number]
const BANDS = [840, 1110, 1385, 1690] // midpoints between band centres

export function cefrOf(r: number): Cefr {
  const i = BANDS.findIndex((b) => r < b)
  return CEFR[i < 0 ? 4 : i]
}

/** Starting difficulty for things without their own rating (dialogue turns, texts): the middle of their band. */
export const CEFR_DIFFICULTY: Record<string, number> = { A1: 700, A2: 970, B1: 1245, B2: 1520, C1: 1850 }
