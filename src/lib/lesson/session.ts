// Session planning and the in-session queue (SPEC §5.3; adaptivity arrives in Phase 5).
// A session is about 20 tasks from one unit plus a real-speed "challenge" clip. Missed tasks come back
// 3–5 tasks later, once, with options reshuffled. Speaking tasks can be dropped mid-session
// ("can't speak now").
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

/** Tasks per session for a daily goal in minutes (about 45 s per task). */
export const sessionSize = (minutes: number) => Math.max(10, Math.min(32, Math.round(minutes * 1.4)))

export function planSession(ctx: Context, size: number, { speaking = true } = {}): Exercise[] {
  const { pack, unit, rng } = ctx
  const own = unit.itemIds.map((id) => pack.items.get(id)).filter((i): i is Item => !!i)
  const uses = new Map<string, number>()
  const n = (share: number) => Math.max(1, Math.round(size * share))

  // Least-used candidates first (random among equals), so one session covers as much of the unit as possible.
  function take<T>(cands: T[], id: (c: T) => string, make: (c: T) => Exercise | null, count: number): Exercise[] {
    const out: Exercise[] = []
    const order = shuffle(rng, cands).sort((a, b) => (uses.get(id(a)) ?? 0) - (uses.get(id(b)) ?? 0))
    for (const c of order) {
      if (out.length === count) break
      const ex = make(c)
      if (!ex) continue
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
  const pairs = minimalPairsFor(ctx, unitWords)
  const exercises: Exercise[] = [
    ...(speaking
      ? [
          ...take(spoken.filter((i) => i.kind !== 'word'), itemId, (i) => repeatAloud(ctx, i, 'repeat'), n(MIX.repeat)),
          ...take(spoken, itemId, (i) => repeatAloud(ctx, i, 'shadow'), n(MIX.shadow)),
          ...take(own.filter((i) => i.kind === 'chunk' || i.kind === 'filler'), itemId, (i) => answerAloud(ctx, i), n(MIX.answerAloud)),
          ...take(pairs, (p) => p[0].id + p[1].id, (p) => minimalPairSay(ctx, p), n(MIX.minimalPairSay)),
          ...(dialogue ? take(nodes, (k) => k, (k) => roleplayTurn(ctx, dialogue, k), n(MIX.roleplay)) : []),
        ]
      : []),
    ...take(spoken, itemId, (i) => listenComprehension(ctx, i), n(MIX.listen) - 1),
    ...take(
      spoken.filter((i) => tokens(i.text).length >= 3),
      itemId,
      (i) => pickWordsHeard(ctx, i),
      n(MIX.pickWords),
    ),
    ...take(pairs, (p) => p[0].id + p[1].id, (p) => minimalPairHear(ctx, p), n(MIX.minimalPair)),
    ...(dialogue ? take(nodes, (k) => k, (k) => chooseResponse(ctx, dialogue, k), n(MIX.response)) : []),
    ...take(phrases, itemId, (i) => tapMeaning(ctx, i), n(MIX.tapMeaning)),
    // phrases only: single-word glosses ("count, tally") are too ambiguous to type from
    ...take(own.filter((i) => i.kind === 'chunk'), itemId, (i) => typeRecall(ctx, i), n(MIX.typeRecall)),
  ]
  const challenge = challengeClip(ctx, new Set(unit.itemIds))
  if (challenge) exercises.push(challenge)

  const ordered = spreadOut(rng, exercises)
  const text = unit.textIds?.map((id) => pack.texts.get(id)).find(Boolean)
  if (text) ordered.splice(Math.floor(ordered.length * 0.6), 0, readText(text))
  return ordered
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

export const PASS = 0.6

/** The running session: current task, answers so far, and missed tasks queued to come back. */
export class SessionQueue {
  readonly items: Exercise[]
  readonly results: Result[] = []
  pos = 0
  private retried = new Set<string>()
  private retryKeys = new Set<string>()

  constructor(
    exercises: Exercise[],
    private rng: Rng,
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
