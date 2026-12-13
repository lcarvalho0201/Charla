// Minimal pairs (pero/perro, caro/carro, mesa/misa…) found automatically among a pack's words.
// Two words are a pair when they differ by one letter and do NOT sound the same. Sound-alike spellings
// are language data (`soundAlike` in languages/<code>.json, e.g. b/v, s/z and silent h in Spanish).
import type { Item } from '../pack'

const stripAccents = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Spelling → rough sound key: accents dropped and sound-alike spellings merged. */
export function soundKey(word: string, soundAlike: [string, string][] = []): string {
  let w = stripAccents(word.toLowerCase())
  for (const [a, b] of soundAlike) w = w.split(a).join(b)
  return w
}

/**
 * All one-letter-apart pairs among words that have audio, in linear time: substitutions share a bucket
 * ("mesa"/"misa" → "m_sa"), insertions/deletions are found by looking each one-letter deletion up
 * among the words themselves ("perro" minus an r → "pero").
 */
export function findMinimalPairs(words: Item[], soundAlike: [string, string][] = []): [Item, Item][] {
  const byText = new Map<string, Item>()
  for (const w of words) {
    const t = w.text.toLowerCase()
    if (w.audio?.length && t.length >= 2 && !/[\s'’]/.test(t) && !byText.has(t)) byText.set(t, w)
  }
  const pairs: [Item, Item][] = []
  const add = (a: Item, b: Item) => {
    if (soundKey(a.text, soundAlike) !== soundKey(b.text, soundAlike)) pairs.push([a, b]) // skip homophones
  }
  const subs = new Map<string, Item[]>()
  for (const [t, w] of byText) {
    for (let i = 0; i < t.length; i++) {
      const k = t.slice(0, i) + '_' + t.slice(i + 1)
      const list = subs.get(k)
      if (list) list.push(w)
      else subs.set(k, [w])
      const shorter = byText.get(t.slice(0, i) + t.slice(i + 1))
      // a double letter ("perro") yields the same deletion twice; count it once
      if (shorter && (i === 0 || t[i] !== t[i - 1])) add(shorter, w)
    }
  }
  for (const list of subs.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) add(list[i], list[j])
  return pairs
}
