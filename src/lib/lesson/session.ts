// Session planning and the in-session queue (SPEC §5.3).
// A session is about 20 tasks: due FSRS reviews from any unit (at most 60%), then the chosen unit's
// items, picked where the predicted success is near 80%, plus a real-speed "challenge" clip. The mix
// leans toward the weakest skill. Missed tasks come back 3–5 tasks later, once. During the session a
// controller keeps the success rate near 80–85%: after a run of easy wins it slips in a harder clip,
// after a run of misses it swaps the next task for an easier one.
import type { Rating, Skill } from '../db'
import { CEFR_DIFFICULTY, expected } from '../adaptive/rating'
import { PASS } from '../adaptive/srs'
import type { Item } from '../pack'
import {
  type Context,
  type Exercise,
  answerAloud,
  chooseResponse,
  isSpeaking,
  minimalPairSay,
  repeatAloud,
  roleplayTurn,
  listenComprehension,
  minimalPairHear,
  pickWordsHeard,
  readText,
  reshuffle,
  tapMeaning,
  tokens,
  typeRecall,
} from './exercises'
import { type Rng, sample, shuffle } from './rng'

// Share of tasks per exercise type (SPEC §5.2: speaking 45, listening 25, reading 25, writing 5, shifted
// toward listening because fast native speech is the learner's weak spot).
const MIX = {
  // speaking ≈ 0.38
  repeat: 0.1,
  shadow: 0.08,
  answerAloud: 0.07,
  minimalPairSay: 0.04,
  roleplay: 0.09,
  // listening ≈ 0.34 (+ challenge clip)
  listen: 0.14,
  pickWords: 0.09,
  minimalPair: 0.05,
  response: 0.06,
  // reading ≈ 0.12 (+ one text), typing 0.05
  tapMeaning: 0.08,
  typeRecall: 0.05,
} as const
type MixKey = keyof typeof MIX
const GROUP: Record<MixKey, Skill> = {
  repeat: 'speaking',
  shadow: 'speaking',
  answerAloud: 'speaking',
  minimalPairSay: 'speaking',
  roleplay: 'speaking',
  listen: 'listening',
  pickWords: 'listening',
  minimalPair: 'listening',
  response: 'listening',
  tapMeaning: 'reading',
  typeRecall: 'vocab',
}

export const TARGET_P = 0.8 // new items: predicted success near 80% (window 0.70–0.90)
export const REVIEW_CAP = 0.6 // due reviews fill at most this share of a session
const MAX_SHIFT = 0.1 // the weakest skill gains up to 10 points of the mix

/** Tasks per session for a daily goal in minutes (about 45 s per task). */
export const sessionSize = (minutes: number) => Math.max(10, Math.min(32, Math.round(minutes * 1.4)))

/**
 * Mix shares, shifted toward the weakest of speaking / listening / reading (taken from the strongest):
 * a 200-point gap moves the full 10 points.
 */
export function skillMix(abilities?: Record<Skill, Rating>): Record<MixKey, number> {
  const mix: Record<MixKey, number> = { ...MIX }
  if (!abilities) return mix
  const groups: Skill[] = ['speaking', 'listening', 'reading']
  const sorted = [...groups].sort((a, b) => abilities[a].r - abilities[b].r)
  const [weak, strong] = [sorted[0], sorted[2]]
  const shift = Math.min(MAX_SHIFT, (abilities[strong].r - abilities[weak].r) / 2000)
  const total = (g: Skill) => (Object.keys(MIX) as MixKey[]).filter((k) => GROUP[k] === g).reduce((a, k) => a + MIX[k], 0)
  const scale: Partial<Record<Skill, number>> = {
    [weak]: (total(weak) + shift) / total(weak),
    [strong]: (total(strong) - shift) / total(strong),
  }
  for (const k of Object.keys(mix) as MixKey[]) mix[k] *= scale[GROUP[k]] ?? 1
  return mix
}

/** The learner's view of an item: its rating for this skill, support level, and whether it's been seen. */
function view(ctx: Context, itemId: string, skill: Skill) {
  const L = ctx.learner
  const state = L?.states.get(`${itemId}|${skill}`)
  const d = state?.rating.r ?? ctx.pack.items.get(itemId)?.difficulty ?? CEFR_DIFFICULTY[ctx.unit.cefr] ?? 1000
  const assist = state?.supportLevel ?? 0
  return {
    state,
    assist,
    p: expected(L?.abilities[skill].r ?? 1000, d, assist),
    due: !!state && Date.parse(state.due) <= (L?.now ?? new Date()).getTime(),
  }
}

/** Stamp an exercise with its support level and predicted success. */
function annotate(ctx: Context, ex: Exercise | null, review = false): Exercise | null {
  if (!ex) return null
  const v = view(ctx, ex.itemId, ex.skill)
  return { ...ex, assist: v.assist, p: v.p, ...(review && { review }) }
}

/** A task that practises one item-skill (for reviews): the natural exercise for that skill and kind. */
export function exerciseFor(ctx: Context, itemId: string, skill: Skill): Exercise | null {
  const item = ctx.pack.items.get(itemId)
  if (item) {
    switch (skill) {
      case 'speaking':
        return item.kind === 'chunk' || item.kind === 'filler' ? answerAloud(ctx, item) : repeatAloud(ctx, item, 'repeat')
      case 'listening':
        return tokens(item.text).length >= 3 && ctx.rng() < 0.4 ? pickWordsHeard(ctx, item) : listenComprehension(ctx, item)
      case 'reading':
        return tapMeaning(ctx, item)
      case 'vocab':
        return typeRecall(ctx, item)
      default:
        return null
    }
  }
  for (const d of ctx.pack.dialogues.values()) {
    if (!itemId.startsWith(`${d.id}:`)) continue
    const node = itemId.slice(d.id.length + 1)
    return skill === 'speaking' ? roleplayTurn(ctx, d, node) : skill === 'listening' ? chooseResponse(ctx, d, node) : null
  }
  return null
}

/** Due reviews for this language, most overdue first, as tasks (at most `max`). */
function dueReviews(ctx: Context, max: number): Exercise[] {
  if (!ctx.learner || max <= 0) return []
  const now = ctx.learner.now.getTime()
  const due = [...ctx.learner.states.values()].filter((s) => Date.parse(s.due) <= now).sort((a, b) => a.due.localeCompare(b.due))
  const out: Exercise[] = []
  for (const s of due) {
    if (out.length === max) break
    const ex = annotate(ctx, exerciseFor(ctx, s.itemId, s.skill), true)
    if (ex) out.push(ex)
  }
  return out
}

export function planSession(ctx: Context, size: number, { speaking = true } = {}): Exercise[] {
  const { pack, unit, rng } = ctx
  const own = unit.itemIds.map((id) => pack.items.get(id)).filter((i): i is Item => !!i)
  const reviews = dueReviews(ctx, Math.floor(size * REVIEW_CAP)).filter((e) => speaking || !isSpeaking(e))
  const reviewed = new Set(reviews.map((e) => `${e.itemId}|${e.skill}`))
  const uses = new Map<string, number>()
  const mix = skillMix(ctx.learner?.abilities)
  const rest = size - reviews.length
  const n = (share: number) => Math.max(1, Math.round(rest * share))

  /**
   * Least-used candidates first, so one session covers as much of the unit as possible. Among equals,
   * items not yet seen (or due) come before ones seen recently, then those closest to the 80% target.
   */
  function take<T>(cands: T[], id: (c: T) => string, make: (c: T) => Exercise | null, count: number, skill?: Skill): Exercise[] {
    const out: Exercise[] = []
    const score = (c: T) => {
      const u = (uses.get(id(c)) ?? 0) * 10
      if (!skill) return u
      const v = view(ctx, id(c), skill)
      return u + (v.state && !v.due ? 3 : 0) + Math.abs(v.p - TARGET_P) * 5
    }
    const order = shuffle(rng, cands)
      .map((c) => ({ c, s: score(c) + rng() * 0.5 }))
      .sort((a, b) => a.s - b.s)
    for (const { c } of order) {
      if (out.length === count) break
      const ex = annotate(ctx, make(c))
      if (!ex || reviewed.has(`${ex.itemId}|${ex.skill}`)) continue
      out.push(ex)
      uses.set(id(c), (uses.get(id(c)) ?? 0) + 1)
    }
    return out
  }
  const itemId = (i: Item) => i.id
  const spoken = own.filter((i) => i.kind !== 'word' && i.audio?.length)
  const phrases = own.filter((i) => i.kind !== 'word')
  const unitWords = new Set(own.filter((i) => i.kind === 'word').map((i) => i.text.toLowerCase()))

  const dialogue = pack.dialogues.get(unit.dialogueId)
  const nodes = Object.keys(dialogue?.nodes ?? {})
  const nodeId = (k: string) => `${dialogue?.id}:${k}`
  const pairs = minimalPairsFor(ctx, unitWords)
  const exercises: Exercise[] = [
    ...reviews,
    ...(speaking
      ? [
          ...take(spoken, itemId, (i) => repeatAloud(ctx, i, 'repeat'), n(mix.repeat), 'speaking'),
          ...take(spoken, itemId, (i) => repeatAloud(ctx, i, 'shadow'), n(mix.shadow), 'speaking'),
          ...take(own.filter((i) => i.kind === 'chunk' || i.kind === 'filler'), itemId, (i) => answerAloud(ctx, i), n(mix.answerAloud), 'speaking'),
          ...take(pairs, (p) => p[0].id + p[1].id, (p) => minimalPairSay(ctx, p), n(mix.minimalPairSay)),
          ...(dialogue ? take(nodes, nodeId, (k) => roleplayTurn(ctx, dialogue, k), n(mix.roleplay), 'speaking') : []),
        ]
      : []),
    ...take(spoken, itemId, (i) => listenComprehension(ctx, i), n(mix.listen) - 1, 'listening'),
    ...take(
      spoken.filter((i) => tokens(i.text).length >= 3),
      itemId,
      (i) => pickWordsHeard(ctx, i),
      n(mix.pickWords),
      'listening',
    ),
    ...take(pairs, (p) => p[0].id + p[1].id, (p) => minimalPairHear(ctx, p), n(mix.minimalPair)),
    ...(dialogue ? take(nodes, nodeId, (k) => chooseResponse(ctx, dialogue, k), n(mix.response), 'listening') : []),
    ...take(phrases, itemId, (i) => tapMeaning(ctx, i), n(mix.tapMeaning), 'reading'),
    // phrases only: single-word glosses ("count, tally") are too ambiguous to type from
    ...take(own.filter((i) => i.kind === 'chunk'), itemId, (i) => typeRecall(ctx, i), n(mix.typeRecall), 'vocab'),
  ]
  const challenge = annotate(ctx, challengeClip(ctx, new Set(unit.itemIds)))
  if (challenge) exercises.push(challenge)

  const ordered = spreadOut(rng, exercises)
  const text = unit.textIds?.map((id) => pack.texts.get(id)).find(Boolean)
  if (text) ordered.splice(Math.floor(ordered.length * 0.6), 0, readText(text))
  return ordered
}

/**
 * Spare tasks for the in-session controller: harder = real-speed native clips above the learner's
 * listening level; easier = the unit's phrases with the highest predicted success, read and tapped.
 */
export function planReserve(ctx: Context, plan: Exercise[] = [], count = 3): Reserve {
  const planned = new Set(plan.map((e) => e.itemId))
  const listening = ctx.learner?.abilities.listening.r ?? 1000
  const hardPool = [...ctx.pack.items.values()].filter(
    (i) => i.kind === 'sentence' && !planned.has(i.id) && i.difficulty > listening + 100 && i.audio?.some((a) => a.origin === 'native') && tokens(i.text).length >= 6,
  )
  const harder: Exercise[] = []
  for (const i of sample(ctx.rng, hardPool, count * 3)) {
    const ex = annotate(ctx, listenComprehension(ctx, i, true))
    if (ex && harder.push(ex) === count) break
  }
  const own = ctx.unit.itemIds.map((id) => ctx.pack.items.get(id)).filter((i): i is Item => !!i && i.kind !== 'word')
  const easier = own
    .map((i) => annotate(ctx, tapMeaning(ctx, i)))
    .filter((e): e is Exercise => !!e)
    .sort((a, b) => (b.p ?? 0) - (a.p ?? 0))
    .slice(0, count)
  return { easier, harder }
}

export interface Reserve {
  easier: Exercise[]
  harder: Exercise[]
}

/**
 * Pairs for the sound drill: ones touching the unit's words first, topped up with common words.
 * Pairs that differ only at the start or end (hace/hacer, un/una) are grammar, not sound, so they are
 * left to the word bank.
 */
function minimalPairsFor(ctx: Context, unitWords: Set<string>): [Item, Item][] {
  const affix = ([a, b]: [Item, Item]) => {
    const [x, y] = [a.text.toLowerCase(), b.text.toLowerCase()]
    return x.startsWith(y) || y.startsWith(x) || x.endsWith(y) || y.endsWith(x)
  }
  const sound = ctx.minimalPairs.filter((p) => !affix(p))
  const inUnit = sound.filter(([a, b]) => unitWords.has(a.text.toLowerCase()) || unitWords.has(b.text.toLowerCase()))
  const common = sound.filter(([a, b]) => (a.freqRank ?? 1e9) < 1500 && (b.freqRank ?? 1e9) < 1500)
  return [...inUnit, ...sample(ctx.rng, common, 12)]
}

/** One longer native sentence from outside the unit, at real speed: practice for fast native speech. */
function challengeClip(ctx: Context, exclude: Set<string>): Exercise | null {
  const pool = [...ctx.pack.items.values()].filter(
    (i) => i.kind === 'sentence' && !exclude.has(i.id) && i.audio?.some((a) => a.origin === 'native') && tokens(i.text).length >= 6,
  )
  for (const i of sample(ctx.rng, pool, 5)) {
    const ex = listenComprehension(ctx, i, true)
    if (ex) return ex
  }
  return null
}

/** Shuffle, then nudge apart neighbours that share an item or exercise type. */
export function spreadOut(rng: Rng, list: Exercise[]): Exercise[] {
  const out = shuffle(rng, list)
  const clash = (a: Exercise, b: Exercise) => a.itemId === b.itemId || a.type === b.type
  for (let i = 1; i < out.length; i++) {
    if (!clash(out[i - 1], out[i])) continue
    const j = out.findIndex((e, k) => k > i && !clash(out[i - 1], e) && (k + 1 >= out.length || !clash(out[i], out[k + 1])))
    if (j > 0) [out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export interface Result {
  ex: Exercise
  outcome: number
  retry: boolean
}

export { PASS }

const WINDOW = 8 // rolling success rate over the last 8 answers
const COOLDOWN = 5 // tasks between two adjustments

/** The running session: current task, answers so far, and missed tasks queued to come back. */
export class SessionQueue {
  readonly items: Exercise[]
  readonly results: Result[] = []
  pos = 0
  /** set when the controller just changed the upcoming task */
  adjusted: 'up' | 'down' | null = null
  private retried = new Set<string>()
  private retryKeys = new Set<string>()
  private cooldown = 0

  constructor(
    exercises: Exercise[],
    private rng: Rng,
    private reserve: Reserve = { easier: [], harder: [] },
  ) {
    this.items = [...exercises]
  }

  get current(): Exercise | undefined {
    return this.items[this.pos]
  }

  get done(): boolean {
    return this.pos >= this.items.length
  }

  /** Record an answer and move on. A miss (first time only) re-queues the task 3–5 tasks later. */
  answer(outcome: number): void {
    const ex = this.items[this.pos]
    if (!ex) return
    const retry = this.retryKeys.has(ex.key)
    this.results.push({ ex, outcome, retry })
    const id = `${ex.type}|${ex.itemId}`
    if (outcome < PASS && !retry && !this.retried.has(id) && ex.type !== 'read-passage' && ex.type !== 'read-realworld') {
      this.retried.add(id)
      const again = reshuffle(this.rng, ex, `${ex.key}:again`)
      this.retryKeys.add(again.key)
      this.items.splice(Math.min(this.items.length, this.pos + 4 + Math.floor(this.rng() * 3)), 0, again)
    }
    this.pos++
    this.adapt()
  }

  /**
   * Target-rate controller (SPEC §5.3): above 90% success over the last 8 answers, slip in a harder clip;
   * below 70%, swap the next task for an easier one. Then wait a few tasks before adjusting again.
   */
  private adapt(): void {
    this.adjusted = null
    if (this.cooldown > 0) return void this.cooldown--
    const recent = this.results.slice(-WINDOW)
    if (recent.length < WINDOW || this.done) return
    const rate = recent.filter((r) => r.outcome >= PASS).length / recent.length
    if (rate > 0.9 && this.reserve.harder.length) {
      this.items.splice(this.pos, 0, this.reserve.harder.shift()!)
      this.adjusted = 'up'
    } else if (rate < 0.7 && this.reserve.easier.length) {
      const i = this.items.findIndex((e, k) => k >= this.pos && !this.retryKeys.has(e.key) && e.type !== 'read-passage' && e.type !== 'read-realworld')
      if (i < 0) return
      this.items[i] = this.reserve.easier.shift()!
      this.adjusted = 'down'
    } else return
    this.cooldown = COOLDOWN
  }

  /** Move on without recording a result (skipped: never counted as a fail). */
  skip(): void {
    this.pos++
  }

  /** "Can't speak now": remove the remaining speaking tasks. */
  dropSpeaking(): number {
    const before = this.items.length
    const keep = this.items.filter((e, i) => i < this.pos || !isSpeaking(e))
    this.items.length = 0
    this.items.push(...keep)
    return before - keep.length
  }

  /** First-try results only (retries show learning, not the starting point). */
  summary(): { tasks: number; correct: number; bySkill: Record<string, { n: number; score: number }>; missed: Exercise[] } {
    const first = this.results.filter((r) => !r.retry)
    const bySkill: Record<string, { n: number; score: number }> = {}
    for (const r of first) {
      const s = (bySkill[r.ex.skill] ??= { n: 0, score: 0 })
      s.n++
      s.score += r.outcome
    }
    return {
      tasks: first.length,
      correct: first.filter((r) => r.outcome >= PASS).length,
      bySkill,
      missed: first.filter((r) => r.outcome < PASS).map((r) => r.ex),
    }
  }
}
