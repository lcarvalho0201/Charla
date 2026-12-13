// Offline tap-to-translate dictionary (dict.json in the pack: lemma entries + inflected form → lemma).
// About 1.7 MB of JSON, so it is only loaded while a session is open and released afterwards.
import { packBase } from './pack'

export interface DictEntry {
  g: string[]
  ipa?: string
  pos?: string
}

export interface Dict {
  entries: Record<string, DictEntry>
  forms: Record<string, string>
}

export interface Lookup extends DictEntry {
  word: string
  lemma: string
}

let loaded: { key: string; dict: Promise<Dict> } | null = null

export function loadDict(lang: string, version: string): Promise<Dict> {
  const key = `${lang}/${version}`
  if (loaded?.key !== key) {
    const dict = fetch(packBase(lang, version) + 'dict.json').then((r) => r.json() as Promise<Dict>)
    loaded = { key, dict }
    dict.catch(() => (loaded = null)) // allow a retry
  }
  return loaded.dict
}

/**
 * Fill gaps from the pack's own one-word items (slang and glue like "neta", "chamba" that the Wiktionary
 * extract lacks). Mutates the loaded dictionary in place.
 */
export function addPackWords(dict: Dict, items: Iterable<{ text: string; translations: string[] }>): void {
  for (const it of items) {
    const w = it.text.toLowerCase().replace(/[^\p{L}\p{M}']/gu, '')
    if (w && !/\s/.test(it.text.trim()) && !dict.entries[w] && !dict.forms[w]) dict.entries[w] = { g: it.translations }
  }
}

export function releaseDict(): void {
  loaded = null
}

/**
 * Look a surface word up. Returns the word's own entry and/or the entry of the lemma it is a form of
 * ("pasa": raisin, and a form of pasar), own entry first.
 */
export function lookup(dict: Dict, word: string): Lookup[] {
  const out: Lookup[] = []
  for (const w of new Set([word, word.toLowerCase()])) {
    if (dict.entries[w]) out.push({ word, lemma: w, ...dict.entries[w] })
    const lemma = dict.forms[w]
    if (lemma && dict.entries[lemma]) out.push({ word, lemma, ...dict.entries[lemma] })
    if (out.length) break
  }
  return out
}
