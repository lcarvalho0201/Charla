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

export function releaseDict(): void {
  loaded = null
}

/** Look a surface word up: exact, then lowercase, then via its inflected form's lemma. */
export function lookup(dict: Dict, word: string): Lookup | null {
  for (const w of [word, word.toLowerCase()]) {
    if (dict.entries[w]) return { word, lemma: w, ...dict.entries[w] }
    const lemma = dict.forms[w]
    if (lemma && dict.entries[lemma]) return { word, lemma, ...dict.entries[lemma] }
  }
  return null
}
