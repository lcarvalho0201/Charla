// Shared test fixture: a tiny Spanish pack with one unit, three dialogues and one text.
import type { Dialogue, Item, Pack, Text, Unit } from '../src/lib/pack'
import type { Context } from '../src/lib/lesson/exercises'
import { findMinimalPairs } from '../src/lib/lesson/pairs'
import { seeded } from '../src/lib/lesson/rng'

export const SPANISH_SOUNDALIKE: [string, string][] = [['v', 'b'], ['z', 's'], ['ce', 'se'], ['ci', 'si'], ['h', '']]
const audio = (f: string) => [{ file: `audio/${f}.m4a`, origin: 'native' as const, license: 'x', durationMs: 900 }]

export function item(id: string, kind: Item['kind'], text: string, en: string, extra: Partial<Item> = {}): Item {
  return { id, kind, text, translations: [en], cefr: 'A1', difficulty: 800, register: 'neutral', tags: [], source: { id: 't', license: 'x' }, audio: audio(id.replace(/\W/g, '')), ...extra }
}

export const words = [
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
export const phrases = [
  item('chunk:para-llevar', 'chunk', 'para llevar', 'to go'),
  item('chunk:con-todo', 'chunk', 'con todo', 'with everything'),
  item('chunk:la-cuenta', 'chunk', 'la cuenta, por favor', 'the check, please'),
  item('chunk:que-me-recomienda', 'chunk', '¿Qué me recomienda?', 'What do you recommend?'),
  item('chunk:algo-mas', 'chunk', '¿Algo más?', 'Anything else?'),
  item('filler:este', 'filler', 'este…', 'um…'),
]
export const sentences = [
  item('sentence:1', 'sentence', 'El perro come la comida.', 'The dog eats the food.'),
  item('sentence:2', 'sentence', '¿Me trae la cuenta, por favor?', 'Can you bring me the check, please?'),
  item('sentence:3', 'sentence', 'Quiero dos tacos de pastor.', 'I want two pastor tacos.'),
  item('sentence:4', 'sentence', 'No tengo efectivo, solo tarjeta.', 'I have no cash, only a card.'),
  item('sentence:5', 'sentence', 'Ayer fuimos a un restaurante muy caro con mis amigos.', 'Yesterday we went to a very expensive restaurant with my friends.'),
  item('sentence:6', 'sentence', 'Mañana tengo que trabajar temprano en la oficina nueva.', 'Tomorrow I have to work early at the new office.'),
]
export const all = [...words, ...phrases, ...sentences]
// a longer native sentence outside the unit: source of the real-speed challenge clip
export const outside = item('sentence:99', 'sentence', 'Oye, ¿ya viste lo que pasó en la tienda de la esquina?', 'Hey, did you see what happened at the corner store?')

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
export const unit: Unit = {
  id: 'u1',
  title: 'Ordering',
  situation: '',
  functions: [],
  cefr: 'A1',
  itemIds: all.map((i) => i.id),
  textIds: ['t1'],
  dialogueId: 'd1',
}
export const pack: Pack = {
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
export const ctx = (seed = 1, extra: Partial<Context> = {}): Context => ({ pack, unit, rng: seeded(seed), minimalPairs: findMinimalPairs(words, SPANISH_SOUNDALIKE), ...extra })

