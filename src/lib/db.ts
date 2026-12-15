// IndexedDB schema (SPEC §4.4). Every progress table is keyed by `lang` first,
// so each language's progress is fully independent (SPEC §1.1).
import Dexie, { type EntityTable } from 'dexie'
import type { StoredCard } from './adaptive/srs'

export type Skill = 'speaking' | 'listening' | 'reading' | 'vocab' | 'grammar'
export const SKILLS: Skill[] = ['speaking', 'listening', 'reading', 'vocab', 'grammar']

export interface Rating {
  r: number
  rd: number
}

export interface Streak {
  current: number
  best: number
  lastDay: string | null
}

export interface Profile {
  lang: string
  abilities: Record<Skill, Rating>
  placementDone: boolean
  /** levels set by the placement test, per skill, and when */
  placement?: { at: string; level: string; levels: Partial<Record<Skill, string>> }
  unlockedUnits: string[]
  /** completed sessions per unit id */
  unitSessions?: Record<string, number>
  streak: Streak
  packVersion?: string
  prefs: { playbackRate: number; showTranslations: 'always' | 'tap' | 'never' }
  createdAt: string
  lastStudiedAt?: string
}

export interface ItemState {
  lang: string
  itemId: string
  skill: Skill
  /** how hard this item is for this learner in this skill (starts at the pack's difficulty) */
  rating: Rating
  fsrs: StoredCard
  /** next review (= fsrs.dueAt), indexed for "due" counts */
  due: string
  supportLevel: 0 | 1 | 2 | 3
  /** consecutive passes (> 0) or fails (< 0), for the support ladder */
  run: number
  lapses: number
  lastSeen: string
}

export interface Attempt {
  id?: number
  ts: string
  lang: string
  itemId: string
  exercise: string
  skill: Skill
  outcome: number
  selfGraded: boolean
  engine?: 'whisper-base' | 'whisper-tiny' | 'webspeech' | 'self'
  transcript?: string
  latencyMs: number
  supportUsed: number
}

export type SpeechEngine = 'auto' | 'whisper' | 'webspeech' | 'self'

export interface Settings {
  id: 'global'
  activeLang: string | null
  engine: SpeechEngine
  theme: 'system' | 'light' | 'dark'
  dailyMinutes: number
  globalStreak: Streak
  lastExportAt?: string
}

export class CharlaDB extends Dexie {
  settings!: EntityTable<Settings, 'id'>
  profiles!: EntityTable<Profile, 'lang'>
  itemStates!: Dexie.Table<ItemState, [string, string, Skill]>
  attempts!: EntityTable<Attempt, 'id'>

  constructor(name = 'charla') {
    super(name)
    this.version(1).stores({
      settings: '&id',
      profiles: '&lang',
      itemStates: '&[lang+itemId+skill], lang, [lang+skill]',
      attempts: '++id, lang, ts, [lang+ts]',
    })
    // Phase 5: FSRS due dates (no item states were written before this version)
    this.version(2).stores({ itemStates: '&[lang+itemId+skill], lang, [lang+skill], [lang+due]' })
  }
}

export const DEFAULT_RATING: Rating = { r: 1000, rd: 350 }

export function defaultSettings(): Settings {
  return {
    id: 'global',
    activeLang: null,
    engine: 'auto',
    theme: 'system',
    dailyMinutes: 15,
    globalStreak: { current: 0, best: 0, lastDay: null },
  }
}

export function newProfile(lang: string, now = new Date()): Profile {
  const abilities = Object.fromEntries(SKILLS.map((s) => [s, { ...DEFAULT_RATING }])) as Record<Skill, Rating>
  return {
    lang,
    abilities,
    placementDone: false,
    unlockedUnits: [],
    streak: { current: 0, best: 0, lastDay: null },
    prefs: { playbackRate: 1, showTranslations: 'tap' },
    createdAt: now.toISOString(),
  }
}

export async function getSettings(db: CharlaDB): Promise<Settings> {
  return (await db.settings.get('global')) ?? defaultSettings()
}

export async function updateSettings(db: CharlaDB, patch: Partial<Omit<Settings, 'id'>>): Promise<Settings> {
  const next = { ...(await getSettings(db)), ...patch }
  await db.settings.put(next)
  return next
}

/** Switch the active language, creating its profile on first use. Never touches other languages. */
export async function switchLanguage(db: CharlaDB, lang: string): Promise<Profile> {
  return db.transaction('rw', db.settings, db.profiles, async () => {
    let profile = await db.profiles.get(lang)
    if (!profile) {
      profile = newProfile(lang)
      await db.profiles.add(profile)
    }
    await updateSettings(db, { activeLang: lang })
    return profile
  })
}

/** Delete one language's progress only. */
export async function resetLanguage(db: CharlaDB, lang: string): Promise<void> {
  await db.transaction('rw', db.profiles, db.itemStates, db.attempts, async () => {
    await db.profiles.delete(lang)
    await db.itemStates.where('lang').equals(lang).delete()
    await db.attempts.where('lang').equals(lang).delete()
  })
}

export const db = new CharlaDB()
