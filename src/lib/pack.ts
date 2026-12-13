// Language packs (SPEC §4.2): versioned static files under /packs/<lang>/<version>/.
// Installing a pack stores every file in the "packs" Cache Storage bucket (the same one the service
// worker serves from), so lessons work offline. Files go straight into the cache via cache.addAll;
// nothing is held in JS memory.
// Types mirror schemas/pack.schema.json.

export type Cefr = 'A1' | 'A2' | 'B1' | 'B2' | 'C1'
export type ItemKind = 'word' | 'chunk' | 'sentence' | 'reduction' | 'filler'

export interface AudioRef {
  file: string
  origin: 'native' | 'tts'
  speaker?: string
  license: string
  durationMs: number
}

export interface SourceRef {
  id: string
  ref?: string
  license: string
  author?: string
}

export interface Item {
  id: string
  kind: ItemKind
  text: string
  translations: string[]
  literal?: string
  audio?: AudioRef[]
  ipa?: string
  lemma?: string
  pos?: string
  freqRank?: number
  cefr: Cefr
  difficulty: number
  register: 'neutral' | 'informal' | 'slang' | 'formal'
  variant?: 'recognize'
  tags: string[]
  falseFriendOf?: { lang: string; word: string; actually: string }[]
  note?: string
  examples?: string[]
  source: SourceRef
  adapted?: boolean
}

export interface Unit {
  id: string
  title: string
  situation: string
  functions: string[]
  cefr: Cefr
  itemIds: string[]
  grammar?: { id: string; title: string; explanation: string }[]
  textIds?: string[]
  dialogueId: string
}

export interface Line {
  text: string
  translation: string
  audio?: AudioRef
}

export interface DialogueNode {
  npc: Line
  responses: { intent: string; accepted: string[]; keywords?: string[][]; next: string | null }[]
  fallback?: Line
}

export interface Dialogue {
  id: string
  title: string
  setting: string
  roles: { npc: string; learner: string }
  start: string
  nodes: Record<string, DialogueNode>
}

export interface Text {
  id: string
  type: 'message' | 'menu' | 'sign' | 'news' | 'story' | 'post' | 'chat'
  title: string
  cefr: Cefr
  body: string
  audio?: AudioRef
  questions: { q: string; options: string[]; answer: number }[]
  adapted: boolean
}

export interface Manifest {
  schemaVersion: 1
  lang: string
  version: string
  builtAt: string
  counts: Record<string, number>
  files: Record<string, { bytes: number; sha256: string }>
  audioBytes: number
  audioFiles: number
  sources: { id: string; name: string; license: string; url: string; note?: string }[]
}

export interface Pack {
  manifest: Manifest
  items: Map<string, Item>
  units: Unit[]
  dialogues: Map<string, Dialogue>
  texts: Map<string, Text>
}

const CACHE = 'packs'
const JSON_FILES = ['items.json', 'units.json', 'dialogues.json', 'texts.json', 'dict.json'] as const

export const packBase = (lang: string, version: string) => `/packs/${lang}/${version}/`

export async function fetchManifest(lang: string, version: string): Promise<Manifest> {
  const res = await fetch(packBase(lang, version) + 'manifest.json')
  if (!res.ok) throw new Error(`Pack ${lang} ${version} not found`)
  return res.json()
}

/** Every audio file a pack references (dialogue lines and texts included). */
function audioFiles(items: Item[], dialogues: Dialogue[], texts: Text[]): string[] {
  const files = new Set<string>()
  for (const i of items) i.audio?.forEach((a) => files.add(a.file))
  for (const d of dialogues) {
    for (const n of Object.values(d.nodes)) {
      if (n.npc.audio) files.add(n.npc.audio.file)
      if (n.fallback?.audio) files.add(n.fallback.audio.file)
    }
  }
  for (const t of texts) if (t.audio) files.add(t.audio.file)
  return [...files]
}

export async function isInstalled(lang: string, version: string): Promise<boolean> {
  if (!('caches' in window)) return false
  const cache = await caches.open(CACHE)
  return !!(await cache.match(packBase(lang, version) + 'manifest.json'))
}

/** Versions of a language's pack with a complete install (manifest present) in Cache Storage. */
export async function installedVersions(lang: string): Promise<string[]> {
  if (!('caches' in window)) return []
  const cache = await caches.open(CACHE)
  const prefix = `${location.origin}/packs/${lang}/`
  return (await cache.keys())
    .map((r) => r.url)
    .filter((u) => u.startsWith(prefix) && u.endsWith('/manifest.json'))
    .map((u) => u.slice(prefix.length).split('/')[0])
}

/**
 * Download a whole pack into Cache Storage. Reports progress as files completed / total.
 * Audio files are named by content hash, so on an upgrade any clip already stored under an older version
 * is copied inside the cache instead of downloaded again. Older versions are removed at the end.
 */
export async function installPack(lang: string, version: string, onProgress?: (done: number, total: number) => void): Promise<void> {
  const base = packBase(lang, version)
  const cache = await caches.open(CACHE)
  const urls = JSON_FILES.map((f) => base + f)
  await cache.addAll(urls)
  const read = async <T>(f: string): Promise<T> => (await (await cache.match(base + f))!.json()) as T
  const [{ items }, { dialogues }, { texts }] = await Promise.all([
    read<{ items: Item[] }>('items.json'),
    read<{ dialogues: Dialogue[] }>('dialogues.json'),
    read<{ texts: Text[] }>('texts.json'),
  ])
  const prefix = `${location.origin}/packs/${lang}/`
  const ownBase = location.origin + base
  const older = new Map<string, Request>() // "audio/<hash>.m4a" -> request under another version
  for (const req of await cache.keys()) {
    if (!req.url.startsWith(prefix) || req.url.startsWith(ownBase)) continue
    const i = req.url.indexOf('/audio/')
    if (i > 0) older.set(req.url.slice(i + 1), req)
  }
  const files = audioFiles(items, dialogues, texts)
  const total = files.length + 1
  let done = 0
  const missing: string[] = []
  for (const f of files) {
    const old = older.get(f)
    const res = old && (await cache.match(old))
    if (res) {
      await cache.put(base + f, res)
      if (++done % 200 === 0) onProgress?.(done, total)
    } else missing.push(base + f)
  }
  const BATCH = 24
  for (let i = 0; i < missing.length; i += BATCH) {
    await cache.addAll(missing.slice(i, i + BATCH))
    onProgress?.(done + Math.min(i + BATCH, missing.length), total)
  }
  await cache.add(base + 'manifest.json') // written last: its presence means "fully installed"
  onProgress?.(total, total)
  for (const req of await cache.keys()) if (req.url.startsWith(prefix) && !req.url.startsWith(ownBase)) await cache.delete(req)
  if (loaded?.manifest.lang === lang) loaded = null
}

/** Remove a pack's files. Progress for that language is kept (it lives in IndexedDB). */
export async function removePack(lang: string): Promise<void> {
  const cache = await caches.open(CACHE)
  const prefix = `${location.origin}/packs/${lang}/`
  for (const req of await cache.keys()) if (req.url.startsWith(prefix)) await cache.delete(req)
  loaded = null
}

let loaded: Pack | null = null

/** Load a pack's lesson data (not the dictionary). Cached in memory for the active language only. */
export async function loadPack(lang: string, version: string): Promise<Pack> {
  if (loaded?.manifest.lang === lang && loaded.manifest.version === version) return loaded
  loaded = null // drop the previous language's data before loading another
  const base = packBase(lang, version)
  const get = async <T>(f: string): Promise<T> => (await fetch(base + f)).json()
  const [manifest, { items }, { units }, { dialogues }, { texts }] = await Promise.all([
    get<Manifest>('manifest.json'),
    get<{ items: Item[] }>('items.json'),
    get<{ units: Unit[] }>('units.json'),
    get<{ dialogues: Dialogue[] }>('dialogues.json'),
    get<{ texts: Text[] }>('texts.json'),
  ])
  loaded = {
    manifest,
    items: new Map(items.map((i) => [i.id, i])),
    units,
    dialogues: new Map(dialogues.map((d) => [d.id, d])),
    texts: new Map(texts.map((t) => [t.id, t])),
  }
  return loaded
}

// One shared <audio> element for all playback (no element per clip).
let player: HTMLAudioElement | null = null

export function playAudio(lang: string, version: string, ref: AudioRef, rate = 1): Promise<void> {
  player ??= new Audio()
  player.pause()
  player.src = packBase(lang, version) + ref.file
  player.playbackRate = rate
  player.preservesPitch = true
  return player.play()
}

/** Play a clip and resolve when it finishes (or is interrupted), e.g. to start shadowing right after. */
export async function playToEnd(lang: string, version: string, ref: AudioRef, rate = 1): Promise<void> {
  await playAudio(lang, version, ref, rate)
  const p = player!
  await new Promise<void>((resolve) => {
    const done = () => {
      p.removeEventListener('ended', done)
      p.removeEventListener('pause', done)
      resolve()
    }
    p.addEventListener('ended', done)
    p.addEventListener('pause', done)
  })
}

/** Play an object URL (the learner's own recording) on the same shared element. */
export function playUrl(url: string): Promise<void> {
  player ??= new Audio()
  player.pause()
  player.src = url
  player.playbackRate = 1
  return player.play()
}

/** Stop playback and drop the clip (end of a session). */
export function stopAudio(): void {
  if (!player) return
  player.pause()
  player.removeAttribute('src')
  player.load()
}
