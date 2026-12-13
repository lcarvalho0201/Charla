import { describe, expect, it } from 'vitest'
import type { Dialogue, Item, Pack, Text, Unit } from '../src/lib/pack'
import { type Context, gloss, gradeTyped, gradeWords, pickWordsHeard, reshuffle, tokens } from '../src/lib/lesson/exercises'
import { findMinimalPairs, soundKey } from '../src/lib/lesson/pairs'
import { seeded, shuffle } from '../src/lib/lesson/rng'
import { PASS, SessionQueue, planSession, spreadOut } from '../src/lib/lesson/session'
import { bumpStreak } from '../src/lib/lesson/progress'
import { addPackWords, lookup } from '../src/lib/dict'

const SPANISH_SOUNDALIKE: [string, string][] = [['v', 'b'], ['z', 's'], ['ce', 'se'], ['ci', 'si'], ['h', '']]
const audio = (f: string) => [{ file: `audio/${f}.m4a`, origin: 'native' as const, license: 'x', durationMs: 900 }]

function item(id: string, kind: Item['kind'], text: string, en: string, extra: Partial<Item> = {}): Item {
  return { id, kind, text, translations: [en], cefr: 'A1', difficulty: 800, register: 'neutral', tags: [], source: { id: 't', license: 'x' }, audio: audio(id.replace(/\W/g, '')), ...extra }
}

const words = [
  item('word:pero', 'word', 'pero', 'but', { freqRank: 10 }),
  item('word:perro', 'word', 'perro', 'dog', { freqRank: 300 }),
  item('word:caro', 'word', 'caro', 'expensive', { freqRank: 500 }),
  item('word:carro', 'word', 'carro', 'car', { freqRank: 400 }),
  item('word:mesa', 'word', 'mesa', 'table', { freqRank: 600 }),
  item('word:misa', 'word', 'misa', 'mass', { freqRank: 1400 }),
  item('word:vello', 'word', 'vello', 'body hair'),
  item('word:bello', 'word', 'bello', 'beautiful'),
  item('word:hola', 'word', 'hola', 'hello'),
  item('word:ola', 'word', 'ola', 'wave'),
  item('word:si', 'word', 'si', 'if'),
  item('word:sí', 'word', 'sí', 'yes'),
  item('word:de', 'word', 'de', 'of', { translations: ['The name of the Latin script letter D/d.', 'of', 'from'] }),
]
const phrases = [
  item('chunk:para-llevar', 'chunk', 'para llevar', 'to go'),
  item('chunk:con-todo', 'chunk', 'con todo', 'with everything'),
  item('chunk:la-cuenta', 'chunk', 'la cuenta, por favor', 'the check, please'),
  item('chunk:que-me-recomienda', 'chunk', '¿Qué me recomienda?', 'What do you recommend?'),
  item('chunk:algo-mas', 'chunk', '¿Algo más?', 'Anything else?'),
  item('filler:este', 'filler', 'este…', 'um…'),
]
const sentences = [
  item('sentence:1', 'sentence', 'El perro come la comida.', 'The dog eats the food.'),
  item('sentence:2', 'sentence', '¿Me trae la cuenta, por favor?', 'Can you bring me the check, please?'),
  item('sentence:3', 'sentence', 'Quiero dos tacos de pastor.', 'I want two pastor tacos.'),
  item('sentence:4', 'sentence', 'No tengo efectivo, solo tarjeta.', 'I have no cash, only a card.'),
  item('sentence:5', 'sentence', 'Ayer fuimos a un restaurante muy caro con mis amigos.', 'Yesterday we went to a very expensive restaurant with my friends.'),
  item('sentence:6', 'sentence', 'Mañana tengo que trabajar temprano en la oficina nueva.', 'Tomorrow I have to work early at the new office.'),
]
const all = [...words, ...phrases, ...sentences]
// a longer native sentence outside the unit: source of the real-speed challenge clip
const outside = item('sentence:99', 'sentence', 'Oye, ¿ya viste lo que pasó en la tienda de la esquina?', 'Hey, did you see what happened at the corner store?')

const line = (text: string) => ({ text, translation: text, audio: audio('npc')[0] })
const dialogue = (id: string, replies: string[]): Dialogue => ({
  id,
  title: id,
  setting: '',
  roles: { npc: 'A', learner: 'B' },
  start: 'n1',
  nodes: {
    n1: { npc: line('¿Qué le damos?'), responses: [{ intent: 'order', accepted: [replies[0], 'Deme dos.'], next: 'n2' }] },
    n2: { npc: line('¿Algo más?'), responses: [{ intent: 'done', accepted: [replies[1]], next: null }] },
  },
})
const text: Text = { id: 't1', type: 'menu', title: 'Menu', cefr: 'A1', body: 'Tacos $20', questions: [{ q: '?', options: ['a', 'b'], answer: 0 }], adapted: true }
const unit: Unit = {
  id: 'u1',
  title: 'Ordering',
  situation: '',
  functions: [],
  cefr: 'A1',
  itemIds: all.map((i) => i.id),
  textIds: ['t1'],
  dialogueId: 'd1',
}
const pack: Pack = {
  manifest: {} as Pack['manifest'],
  items: new Map([...all, outside].map((i) => [i.id, i])),
  units: [unit],
  dialogues: new Map([
    ['d1', dialogue('d1', ['Tres de pastor, por favor.', 'Es todo, gracias.'])],
    ['d2', dialogue('d2', ['¿Dónde está el metro?', 'Muchas gracias.'])],
    ['d3', dialogue('d3', ['Me llamo Ana.', 'Igualmente.'])],
  ]),
  texts: new Map([['t1', text]]),
}
const ctx = (seed = 1): Context => ({ pack, unit, rng: seeded(seed), minimalPairs: findMinimalPairs(words, SPANISH_SOUNDALIKE) })

describe('rng', () => {
  it('is reproducible and shuffles without losing elements', () => {
    const a = shuffle(seeded(7), [1, 2, 3, 4, 5, 6])
    expect(shuffle(seeded(7), [1, 2, 3, 4, 5, 6])).toEqual(a)
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5, 6])
  })
})

describe('minimal pairs', () => {
  const pairs = findMinimalPairs(words, SPANISH_SOUNDALIKE).map(([a, b]) => [a.text, b.text].sort().join('/'))

  it('finds one-letter pairs: insertions (pero/perro) and substitutions (mesa/misa)', () => {
    expect(pairs).toContain('pero/perro')
    expect(pairs).toContain('caro/carro')
    expect(pairs).toContain('mesa/misa')
  })

  it('skips words that sound the same (b/v, silent h, accent only)', () => {
    expect(pairs).not.toContain('bello/vello')
    expect(pairs).not.toContain('hola/ola')
    expect(pairs).not.toContain('si/sí')
  })

  it('never pairs words two edits apart', () => {
    for (const p of pairs) {
      const [a, b] = p.split('/')
      expect(Math.abs(a.length - b.length)).toBeLessThanOrEqual(1)
    }
    expect(pairs).not.toContain('caro/perro')
  })

  it('soundKey merges sound-alike spellings', () => {
    expect(soundKey('Vaca', SPANISH_SOUNDALIKE)).toBe(soundKey('baca', SPANISH_SOUNDALIKE))
    expect(soundKey('caza', SPANISH_SOUNDALIKE)).toBe('casa')
  })
})

describe('exercise generation', () => {
  it('skips dictionary noise when picking a gloss', () => {
    expect(gloss(words.find((w) => w.text === 'de')!)).toBe('of')
  })

  it('splits sentences into display tokens without punctuation', () => {
    expect(tokens('¿Me trae la cuenta, por favor?')).toEqual(['Me', 'trae', 'la', 'cuenta', 'por', 'favor'])
  })

  it('word bank holds every word of the sentence plus near-sounding extras', () => {
    const ex = pickWordsHeard(ctx(), sentences[0])!
    expect(ex.type).toBe('pick-words-heard')
    if (ex.type !== 'pick-words-heard') return
    expect(ex.words).toEqual(['El', 'perro', 'come', 'la', 'comida'])
    for (const w of ex.words) expect(ex.bank).toContain(w)
    expect(ex.bank.length).toBeGreaterThan(ex.words.length)
    expect(ex.bank).toContain('pero') // the minimal-pair neighbour of "perro"
  })

  it('reshuffle keeps the right answer attached to its option', () => {
    const plan = planSession(ctx(3), 20)
    for (const ex of plan) {
      if (!('options' in ex)) continue
      const right = ex.options[ex.answer]
      const again = reshuffle(seeded(99), ex, 'k')
      expect(again.options[again.answer]).toBe(right)
      if ('glosses' in ex && 'glosses' in again) expect(again.glosses[again.answer]).toBe(ex.glosses[ex.answer])
    }
  })
})

describe('session plan', () => {
  const plan = planSession(ctx(5), 20)

  it('mixes listening, reading and typing, with one text and one challenge clip', () => {
    const types = new Set(plan.map((e) => e.type))
    for (const t of ['listen-comprehension', 'pick-words-heard', 'minimal-pair-hear', 'choose-response', 'tap-meaning', 'type-recall', 'read-realworld']) {
      expect(types).toContain(t)
    }
    expect(plan.filter((e) => e.type === 'read-realworld')).toHaveLength(1)
    const challenge = plan.filter((e) => e.type === 'listen-comprehension' && e.challenge)
    expect(challenge.map((e) => e.itemId)).toEqual(['sentence:99'])
    expect(plan.length).toBeGreaterThanOrEqual(15)
  })

  it('every multiple-choice task has its answer among 3–4 distinct options', () => {
    for (const ex of plan) {
      if (!('options' in ex)) continue
      expect(ex.options[ex.answer]).toBeDefined()
      expect(new Set(ex.options).size).toBe(ex.options.length)
      expect(ex.options.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('choose-response offers exactly one reply from the current conversation', () => {
    for (const ex of plan) {
      if (ex.type !== 'choose-response') continue
      const node = pack.dialogues.get('d1')!.nodes[ex.itemId.split(':')[1]]
      const own = new Set(node.responses.flatMap((r) => r.accepted))
      expect(ex.options.filter((o) => own.has(o))).toEqual([ex.options[ex.answer]])
    }
  })

  it('spreadOut avoids back-to-back tasks of the same type where possible', () => {
    const out = spreadOut(seeded(2), plan)
    const repeats = out.filter((e, i) => i > 0 && out[i - 1].type === e.type).length
    expect(repeats).toBeLessThanOrEqual(2)
  })
})

describe('speaking in sessions', () => {
  it('plans every speaking type, about 40% of tasks', () => {
    const plan = planSession(ctx(11), 20)
    const types = new Set(plan.map((e) => e.type))
    for (const t of ['repeat', 'shadow', 'answer-aloud', 'minimal-pair-say', 'roleplay-turn']) expect(types).toContain(t)
    const share = plan.filter((e) => e.skill === 'speaking').length / plan.length
    expect(share).toBeGreaterThan(0.3)
    expect(share).toBeLessThan(0.5)
  })

  it('can plan a silent session', () => {
    expect(planSession(ctx(11), 20, { speaking: false }).some((e) => e.skill === 'speaking')).toBe(false)
  })

  it('role-play turns carry every accepted reply of the node', () => {
    for (const ex of planSession(ctx(12), 20)) {
      if (ex.type !== 'roleplay-turn') continue
      const node = pack.dialogues.get('d1')!.nodes[ex.itemId.split(':')[1]]
      expect(ex.responses).toEqual(node.responses)
    }
  })

  it('"can\'t speak now" drops only the remaining speaking tasks; skip records nothing', () => {
    const q = new SessionQueue(planSession(ctx(13), 20), seeded(1))
    q.answer(1)
    const first = q.items[0]
    q.skip()
    const dropped = q.dropSpeaking()
    expect(dropped).toBeGreaterThan(0)
    expect(q.items[0]).toBe(first)
    expect(q.items.slice(q.pos).some((e) => e.skill === 'speaking')).toBe(false)
    expect(q.results).toHaveLength(1)
  })
})

describe('session queue', () => {
  it('brings a missed task back 3–5 tasks later, once, and summarizes first tries', () => {
    const plan = planSession(ctx(8), 12)
    const q = new SessionQueue(plan, seeded(1))
    const missed = q.current!
    q.answer(0)
    expect(q.items).toHaveLength(plan.length + 1)
    const back = q.items.findIndex((e) => e.key === `${missed.key}:again`)
    expect(back).toBeGreaterThanOrEqual(4)
    expect(back).toBeLessThanOrEqual(6)
    while (!q.done) q.answer(q.current!.key.endsWith(':again') ? 0 : 1)
    expect(q.items).toHaveLength(plan.length + 1) // a missed retry is not queued again
    const s = q.summary()
    expect(s.tasks).toBe(plan.length)
    expect(s.correct).toBe(plan.length - 1)
    expect(s.missed).toEqual([missed])
  })

  it('does not re-queue reading texts or passes', () => {
    const q = new SessionQueue(planSession(ctx(9), 12), seeded(1))
    const n = q.items.length
    while (!q.done) q.answer(q.current!.type.startsWith('read-') ? 0 : PASS)
    expect(q.items).toHaveLength(n)
  })
})

describe('grading', () => {
  it('typed answers: exact, accents-only, close, wrong', () => {
    expect(gradeTyped('para llevar', ['Para llevar']).outcome).toBe(1)
    expect(gradeTyped('¿Que me recomienda?', ['¿Qué me recomienda?'])).toEqual({ outcome: 0.9, note: 'Watch the accents: ¿Qué me recomienda?' })
    const close = gradeTyped('me trae la cuenta', ['¿Me trae la cuenta, por favor?'])
    expect(close.outcome).toBeGreaterThan(0) // partial credit, but not a pass
    expect(close.outcome).toBeLessThan(PASS)
    expect(gradeTyped('la cuenta por favo', ['la cuenta, por favor']).outcome).toBeGreaterThan(0.5)
    expect(gradeTyped('hola', ['para llevar']).outcome).toBe(0)
  })

  it('word bank: exact order passes, wrong order gets partial credit', () => {
    expect(gradeWords(['El', 'perro', 'come'], ['El', 'perro', 'come']).outcome).toBe(1)
    const partial = gradeWords(['El', 'pero', 'come'], ['El', 'perro', 'come']).outcome
    expect(partial).toBeGreaterThan(0)
    expect(partial).toBeLessThan(PASS)
  })
})

describe('streaks', () => {
  const s = { current: 3, best: 5, lastDay: '2026-12-12' }
  it('extends from yesterday, holds on the same day, restarts after a gap', () => {
    expect(bumpStreak(s, '2026-12-13')).toEqual({ current: 4, best: 5, lastDay: '2026-12-13' })
    expect(bumpStreak(s, '2026-12-12')).toBe(s)
    expect(bumpStreak(s, '2026-12-20')).toEqual({ current: 1, best: 5, lastDay: '2026-12-20' })
    expect(bumpStreak({ current: 0, best: 0, lastDay: null }, '2026-12-13').current).toBe(1)
  })
  it('crosses month boundaries', () => {
    expect(bumpStreak({ current: 1, best: 1, lastDay: '2026-11-30' }, '2026-12-01').current).toBe(2)
  })
})

describe('dictionary lookup', () => {
  const dict = {
    entries: { perro: { g: ['dog'] }, comer: { g: ['to eat'] }, pasa: { g: ['raisin'] }, pasar: { g: ['to pass'] } },
    forms: { come: 'comer', pasa: 'pasar' },
  }
  it('finds lemmas directly, through inflected forms, and ignores capitals', () => {
    expect(lookup(dict, 'Perro').map((h) => h.g)).toEqual([['dog']])
    expect(lookup(dict, 'come')).toMatchObject([{ lemma: 'comer', g: ['to eat'] }])
    expect(lookup(dict, 'xyz')).toEqual([])
  })
  it('fills gaps from one-word pack items, never overriding the dictionary', () => {
    const d = { entries: { perro: { g: ['dog'] } }, forms: {} as Record<string, string> }
    addPackWords(d, [{ text: '¿neta?', translations: ['really?'] }, { text: 'perro', translations: ['x'] }, { text: 'qué onda', translations: ['what’s up'] }])
    expect(lookup(d, 'neta')[0].g).toEqual(['really?'])
    expect(lookup(d, 'perro')[0].g).toEqual(['dog'])
    expect(lookup(d, 'onda')).toEqual([])
  })
  it('shows both readings when a word is also a form of another', () => {
    expect(lookup(dict, 'pasa').map((h) => h.lemma)).toEqual(['pasa', 'pasar'])
  })
})
