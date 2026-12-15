// Placement test (SPEC §5.1): about 5 minutes. 12 adaptive listening questions, then 4 sentences to repeat
// aloud. Each question is picked near the current estimate; the estimate moves with a shrinking step,
// corrected for guessing on 4-option questions. The result seeds the skill ratings.
import type { Rating, Skill } from '../db'
import type { Item } from '../pack'
import type { Rng } from '../lesson/rng'
import { type Cefr, CEFR, cefrOf, expected } from './rating'

export const LISTEN_STEPS = 12
export const SPEAK_STEPS = 4
const GUESS = 0.25 // 4 options
// Estimates stay on the pack's scale: below A1 or above C1 there are no items to tell levels apart.
const FLOOR = 600
const CEILING = 2000

export interface PlacementResult {
  abilities: Partial<Record<Skill, Rating>>
  levels: Partial<Record<Skill, Cefr>>
  /** overall level: units below it are marked skippable */
  level: Cefr
}

export class Placement {
  private theta: Record<'listening' | 'speaking', number>
  private n = { listening: 0, speaking: 0 }
  private used = new Set<string>()
  private current: { skill: 'listening' | 'speaking'; item: Item } | null = null

  constructor(
    private pool: Item[], // items with native audio, any level
    private rng: Rng,
    start = 1000,
  ) {
    this.theta = { listening: start, speaking: start }
  }

  get step(): number {
    return this.n.listening + this.n.speaking
  }
  static readonly total = LISTEN_STEPS + SPEAK_STEPS

  /** The next item to ask (closest unused difficulty to the estimate), or null when the test is done. */
  next(): { skill: 'listening' | 'speaking'; item: Item } | null {
    const skill = this.n.listening < LISTEN_STEPS ? 'listening' : this.n.speaking < SPEAK_STEPS ? 'speaking' : null
    if (!skill) return (this.current = null)
    // Speaking starts from the listening result: production usually trails comprehension.
    if (skill === 'speaking' && this.n.speaking === 0) this.theta.speaking = Math.max(FLOOR, this.theta.listening - 100)
    const target = this.theta[skill]
    const fits = (i: Item) => !this.used.has(i.id) && (skill === 'listening' || i.text.split(/\s+/).length <= 10)
    const near = this.pool
      .filter(fits)
      .sort((a, b) => Math.abs(a.difficulty - target) - Math.abs(b.difficulty - target))
      .slice(0, 4)
    const item = near[Math.floor(this.rng() * near.length)]
    if (!item) return (this.current = null)
    this.used.add(item.id)
    return (this.current = { skill, item })
  }

  /** Record the answer to the current question (0–1). */
  answer(outcome: number): void {
    if (!this.current) return
    const { skill, item } = this.current
    const k = Math.max(60, 260 / (1 + 0.3 * this.n[skill])) // big steps first, then settle
    const p = expected(this.theta[skill], item.difficulty)
    const predicted = skill === 'listening' ? GUESS + (1 - GUESS) * p : p
    this.theta[skill] = Math.min(CEILING, Math.max(FLOOR, this.theta[skill] + k * (outcome - predicted)))
    this.n[skill]++
    this.current = null
  }

  /** Skip the current question without moving the estimate (e.g. the mic failed). */
  skip(): void {
    if (this.current) this.n[this.current.skill]++
    this.current = null
  }

  result(): PlacementResult {
    const { listening: l, speaking: s } = this.theta
    const spoke = this.n.speaking > 0
    const speaking = spoke ? s : l - 100
    const abilities: PlacementResult['abilities'] = {
      listening: { r: l, rd: 120 },
      speaking: { r: speaking, rd: spoke ? 150 : 250 },
      reading: { r: l + 50, rd: 200 }, // reading is usually ahead of listening; refined by practice
      vocab: { r: (l + speaking) / 2, rd: 200 },
    }
    const levels = Object.fromEntries(Object.entries(abilities).map(([k, v]) => [k, cefrOf(v.r)]))
    return { abilities, levels, level: CEFR[Math.min(CEFR.indexOf(cefrOf(l)), CEFR.indexOf(cefrOf(speaking)) + 1)] }
  }
}
