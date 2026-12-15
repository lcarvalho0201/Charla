// Exercise generation (SPEC §4.3): exercises are built at runtime from pack items, dialogues and texts.
// Everything here is pure (no DOM, no storage) so it can be tested with a seeded Rng.
import type { ItemState, Rating, Skill } from '../db'
import type { SupportLevel } from '../adaptive/rating'
import type { AudioRef, Dialogue, DialogueNode, Item, Line, Pack, Text, Unit } from '../pack'
import { compareWords, normalize } from '../speech/compare'
import { type Rng, sample, shuffle } from './rng'

export type ExerciseType =
  | 'repeat'
  | 'shadow'
  | 'answer-aloud'
  | 'minimal-pair-say'
  | 'roleplay-turn'
  | 'listen-comprehension'
  | 'choose-response'
  | 'pick-words-heard'
  | 'minimal-pair-hear'
  | 'read-passage'
  | 'read-realworld'
  | 'tap-meaning'
  | 'type-recall'

interface Base {
  key: string // unique within a session
  skill: Skill
  itemId: string // what the attempt is logged against (item id, text id or dialogue:node)
  /** support level it's shown with (support ladder): 1 slower audio, 2 hints, 3 text + translation */
  assist?: SupportLevel
  /** predicted chance of success (planner) */
  p?: number
  /** a due FSRS review rather than new practice */
  review?: boolean
}

interface Choice {
  options: string[]
  answer: number
}

export type Exercise =
  | (Base & Choice & { type: 'listen-comprehension'; audio: AudioRef; text: string; challenge: boolean })
  | (Base & Choice & { type: 'tap-meaning'; text: string; audio?: AudioRef })
  | (Base & Choice & { type: 'choose-response'; npc: Line })
  | (Base & Choice & { type: 'minimal-pair-hear'; audio: AudioRef; glosses: string[] })
  | (Base & { type: 'pick-words-heard'; audio: AudioRef; text: string; translation: string; words: string[]; bank: string[] })
  | (Base & { type: 'read-passage' | 'read-realworld'; text: Text })
  | (Base & { type: 'type-recall'; prompt: string; answers: string[]; audio?: AudioRef })
  | SpeakingExercise

/** Speaking tasks: the learner answers out loud and the speech grader scores it (speech/grade.ts). */
export type SpeakingExercise =
  // repeat: hear it (text hidden), say it · shadow: read along, speak right after the clip
  | (Base & { type: 'repeat' | 'shadow'; text: string; translation: string; audio: AudioRef; accepted: string[] })
  | (Base & { type: 'answer-aloud'; prompt: string; text: string; accepted: string[]; audio?: AudioRef })
  | (Base & { type: 'minimal-pair-say'; target: string; other: string; gloss: string; audio?: AudioRef })
  | (Base & { type: 'roleplay-turn'; title: string; npc: Line; responses: DialogueNode['responses'] })

export const isSpeaking = (ex: Exercise): ex is SpeakingExercise => ex.skill === 'speaking'

/** First usable English gloss (skips dictionary noise like "The name of the Latin script letter D"). */
export function gloss(item: Item): string {
  return item.translations.find((t) => !/^the name of the .*letter/i.test(t)) ?? item.translations[0] ?? ''
}

const kindGroup = (k: Item['kind']) => (k === 'sentence' ? 'sentence' : k === 'word' ? 'word' : 'phrase')
const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length

/** One correct option plus distractors, shuffled. Returns null if there aren't enough distinct options. */
function choice(rng: Rng, correct: string, candidates: string[], n = 3): Choice | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim()
  const seen = new Set([norm(correct)])
  const distractors: string[] = []
  for (const c of candidates) {
    const k = norm(c)
    if (!k || seen.has(k)) continue
    seen.add(k)
    distractors.push(c)
    if (distractors.length === n) break
  }
  if (distractors.length < Math.min(n, 2)) return null
  const options = shuffle(rng, [correct, ...distractors])
  return { options, answer: options.indexOf(correct) }
}

/**
 * English meaning options for an item: distractors come from the same kind of item, preferring ones of
 * similar length (closer = harder to rule out at a glance), shuffled within that band.
 */
function meaningChoice(rng: Rng, item: Item, pool: Item[]): Choice | null {
  const correct = gloss(item)
  const len = correct.length
  const others = pool.filter((p) => p.id !== item.id && kindGroup(p.kind) === kindGroup(item.kind))
  const near = others
    .map((p) => ({ g: gloss(p), d: Math.abs(gloss(p).length - len) + rng() * 12 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 12)
  return choice(rng, correct, shuffle(rng, near).map((x) => x.g))
}

/** Re-shuffle a multiple-choice exercise so a retry can't be answered from position memory. */
export function reshuffle<E extends Exercise>(rng: Rng, ex: E, key: string): E {
  if (!('options' in ex)) return { ...ex, key }
  const order = shuffle(rng, ex.options.map((_, i) => i))
  const next = { ...ex, key, options: order.map((i) => ex.options[i]), answer: order.indexOf(ex.answer) } as E
  if ('glosses' in ex && 'glosses' in next) next.glosses = order.map((i) => ex.glosses[i])
  return next
}

export interface Context {
  pack: Pack
  unit: Unit
  rng: Rng
  /** pairs of [a, b] word items that differ by one sound (see pairs.ts) */
  minimalPairs: [Item, Item][]
  /** the learner's ratings and item states for this language (absent = a fresh learner) */
  learner?: Learner
}

export interface Learner {
  abilities: Record<Skill, Rating>
  /** keyed `${itemId}|${skill}` */
  states: Map<string, ItemState>
  now: Date
}

let seq = 0
const key = (type: string, id: string) => `${type}:${id}:${seq++}`

export function listenComprehension(ctx: Context, item: Item, challenge = false): Exercise | null {
  const audio = item.audio?.find((a) => a.origin === 'native') ?? item.audio?.[0]
  if (!audio) return null
  const c = meaningChoice(ctx.rng, item, unitPool(ctx, item))
  if (!c) return null
  return { type: 'listen-comprehension', key: key('lc', item.id), skill: 'listening', itemId: item.id, audio, text: item.text, challenge, ...c }
}

export function tapMeaning(ctx: Context, item: Item): Exercise | null {
  const c = meaningChoice(ctx.rng, item, unitPool(ctx, item))
  if (!c) return null
  return { type: 'tap-meaning', key: key('tm', item.id), skill: 'reading', itemId: item.id, text: item.text, audio: item.audio?.[0], ...c }
}

/** Hear the other person's line, pick a reply that fits. Distractors are replies from other conversations. */
export function chooseResponse(ctx: Context, dialogue: Dialogue, nodeId: string): Exercise | null {
  const node = dialogue.nodes[nodeId]
  if (!node?.responses.length || !node.npc.audio) return null
  const own = new Set(node.responses.flatMap((r) => r.accepted))
  const correct = sample(ctx.rng, node.responses, 1)[0].accepted[0]
  const elsewhere = [...ctx.pack.dialogues.values()]
    .filter((d) => d.id !== dialogue.id)
    .flatMap((d) => Object.values(d.nodes).flatMap((n) => n.responses.map((r) => r.accepted[0])))
    .filter((t) => !own.has(t))
  const c = choice(ctx.rng, correct, shuffle(ctx.rng, elsewhere))
  if (!c) return null
  return { type: 'choose-response', key: key('cr', `${dialogue.id}:${nodeId}`), skill: 'listening', itemId: `${dialogue.id}:${nodeId}`, npc: node.npc, ...c }
}

/** First-letter hint: "para llevar" → "p___ l_____". */
export const firstLetters = (text: string) => text.replace(/(\p{L})(\p{L}*)/gu, (_, f: string, r: string) => f + '_'.repeat(r.length))

/** Display tokens of a sentence: words with surrounding punctuation removed, case and accents kept. */
export function tokens(text: string): string[] {
  return text
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean)
}

/**
 * Build the sentence you hear from a word bank. Extra tiles are one-letter neighbours of words in the
 * sentence when the pack has them (so you have to really listen), otherwise words of similar length.
 */
export function pickWordsHeard(ctx: Context, item: Item): Exercise | null {
  const audio = item.audio?.find((a) => a.origin === 'native') ?? item.audio?.[0]
  const words = tokens(item.text)
  if (!audio || words.length < 3 || words.length > 10) return null
  const inSentence = new Set(words.map((w) => w.toLowerCase()))
  const near: string[] = []
  for (const [a, b] of ctx.minimalPairs) {
    if (inSentence.has(a.text.toLowerCase()) && !inSentence.has(b.text.toLowerCase())) near.push(b.text)
    if (inSentence.has(b.text.toLowerCase()) && !inSentence.has(a.text.toLowerCase())) near.push(a.text)
  }
  const filler = sample(
    ctx.rng,
    unitPool(ctx, item).filter((p) => p.kind === 'word' && !inSentence.has(p.text.toLowerCase())).map((p) => p.text),
    6,
  )
  const extras = [...new Set([...shuffle(ctx.rng, near), ...filler])].slice(0, words.length > 6 ? 3 : 2)
  return {
    type: 'pick-words-heard',
    key: key('pw', item.id),
    skill: 'listening',
    itemId: item.id,
    audio,
    text: item.text,
    translation: gloss(item),
    words,
    bank: shuffle(ctx.rng, [...words, ...extras]),
  }
}

export function minimalPairHear(ctx: Context, pair: [Item, Item]): Exercise | null {
  const target = ctx.rng() < 0.5 ? 0 : 1
  const audio = pair[target].audio?.[0]
  if (!audio) return null
  return {
    type: 'minimal-pair-hear',
    key: key('mp', pair[target].id),
    skill: 'listening',
    itemId: pair[target].id,
    audio,
    options: pair.map((p) => p.text),
    glosses: pair.map(gloss),
    answer: target,
  }
}

export function readText(text: Text): Exercise {
  const realworld = text.type !== 'story' && text.type !== 'news'
  return { type: realworld ? 'read-realworld' : 'read-passage', key: key('rt', text.id), skill: 'reading', itemId: text.id, text }
}

/** See the English, type the phrase. Accepts the item's text; grading is lenient (see gradeTyped). */
export function typeRecall(_ctx: Context, item: Item): Exercise | null {
  if (wordCount(item.text) > 6) return null
  return { type: 'type-recall', key: key('tr', item.id), skill: 'vocab', itemId: item.id, prompt: gloss(item), answers: [item.text], audio: item.audio?.[0] }
}

// ---- speaking ----------------------------------------------------------------------------------------

const nativeFirst = (item: Item) => item.audio?.find((a) => a.origin === 'native') ?? item.audio?.[0]

export function repeatAloud(_ctx: Context, item: Item, type: 'repeat' | 'shadow'): Exercise | null {
  const audio = nativeFirst(item)
  if (!audio || wordCount(item.text) > (type === 'shadow' ? 12 : 14)) return null
  return { type, key: key(type, item.id), skill: 'speaking', itemId: item.id, text: item.text, translation: gloss(item), audio, accepted: [item.text] }
}

/** See the English, say the phrase. */
export function answerAloud(_ctx: Context, item: Item): Exercise | null {
  if (wordCount(item.text) > 7) return null
  return { type: 'answer-aloud', key: key('aa', item.id), skill: 'speaking', itemId: item.id, prompt: gloss(item), text: item.text, accepted: [item.text], audio: item.audio?.[0] }
}

export function minimalPairSay(ctx: Context, pair: [Item, Item]): Exercise | null {
  const t = ctx.rng() < 0.5 ? 0 : 1
  const [target, other] = [pair[t], pair[1 - t]]
  return { type: 'minimal-pair-say', key: key('ms', target.id), skill: 'speaking', itemId: target.id, target: target.text, other: other.text, gloss: gloss(target), audio: target.audio?.[0] }
}

/** One turn of the unit's conversation: hear the other person, answer in your own words. */
export function roleplayTurn(_ctx: Context, dialogue: Dialogue, nodeId: string): Exercise | null {
  const node = dialogue.nodes[nodeId]
  if (!node?.responses.length) return null
  return { type: 'roleplay-turn', key: key('rp', `${dialogue.id}:${nodeId}`), skill: 'speaking', itemId: `${dialogue.id}:${nodeId}`, title: dialogue.title, npc: node.npc, responses: node.responses }
}

/** Distractor pool: the unit's own items first (related vocabulary), then the whole pack. */
function unitPool(ctx: Context, item: Item): Item[] {
  const own = ctx.unit.itemIds.map((id) => ctx.pack.items.get(id)).filter((i): i is Item => !!i)
  const sameKind = own.filter((i) => kindGroup(i.kind) === kindGroup(item.kind))
  if (sameKind.length >= 8) return own
  // too few of this kind in the unit: add a random slice of the pack
  const extra = sample(ctx.rng, [...ctx.pack.items.values()].filter((i) => kindGroup(i.kind) === kindGroup(item.kind) && i.cefr === item.cefr), 40)
  return [...own, ...extra]
}

// ---- grading ---------------------------------------------------------------------------------------

export interface Graded {
  outcome: number // 0–1
  note?: string
}

/**
 * Typed answer. Exact (ignoring case and punctuation) = 1. Right except for accents = 0.9 with a note.
 * Close (one or two words off) = partial credit. Otherwise 0.
 */
export function gradeTyped(input: string, answers: string[]): Graded {
  let best: Graded = { outcome: 0 }
  for (const a of answers) {
    const exact = normalize(input, false).join(' ') === normalize(a, false).join(' ')
    if (exact) return { outcome: 1 }
    if (normalize(input).join(' ') === normalize(a).join(' ')) {
      best = { outcome: 0.9, note: `Watch the accents: ${a}` }
      continue
    }
    const score = compareWords(a, input).score
    if (score >= 0.6 && score * 0.8 > best.outcome) best = { outcome: Math.round(score * 80) / 100, note: `Almost: ${a}` }
  }
  return best
}

/** Word-bank answer: exact order = 1; otherwise the share of words in the right place, as partial credit. */
export function gradeWords(picked: string[], words: string[]): Graded {
  const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
  if (picked.length === words.length && picked.every((w, i) => same(w, words[i]))) return { outcome: 1 }
  const score = compareWords(words.join(' '), picked.join(' ')).score
  return { outcome: Math.max(0, Math.round(score * 70) / 100) }
}
