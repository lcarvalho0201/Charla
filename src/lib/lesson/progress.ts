// Saving what happens in a session. Everything is keyed by language (SPEC §1.1).
import type { Attempt, CharlaDB, Streak } from '../db'
import { getSettings } from '../db'

/** Local calendar day, YYYY-MM-DD. */
export const dayOf = (d = new Date()) => d.toLocaleDateString('en-CA')

/** Studying today extends a streak that last counted yesterday; a gap restarts it at 1. */
export function bumpStreak(s: Streak, today: string): Streak {
  if (s.lastDay === today) return s
  const y = new Date(`${today}T12:00:00`)
  y.setDate(y.getDate() - 1)
  const current = s.lastDay === dayOf(y) ? s.current + 1 : 1
  return { current, best: Math.max(s.best, current), lastDay: today }
}

export async function logAttempt(db: CharlaDB, a: Omit<Attempt, 'id' | 'ts'>): Promise<void> {
  await db.attempts.add({ ...a, ts: new Date().toISOString() })
}

/** Called when a session ends with at least one answer: streaks, last studied, and (for lesson sessions) sessions per unit. */
export async function finishSession(db: CharlaDB, lang: string, unitId?: string, now = new Date()): Promise<void> {
  const today = dayOf(now)
  await db.transaction('rw', db.profiles, db.settings, async () => {
    const p = await db.profiles.get(lang)
    if (p) {
      p.streak = bumpStreak(p.streak, today)
      p.lastStudiedAt = now.toISOString()
      if (unitId) p.unitSessions = { ...p.unitSessions, [unitId]: (p.unitSessions?.[unitId] ?? 0) + 1 }
      await db.profiles.put(p)
    }
    const s = await getSettings(db)
    await db.settings.put({ ...s, globalStreak: bumpStreak(s.globalStreak, today) })
  })
}

export async function setPlaybackRate(db: CharlaDB, lang: string, rate: number): Promise<void> {
  const p = await db.profiles.get(lang)
  if (p) await db.profiles.put({ ...p, prefs: { ...p.prefs, playbackRate: rate } })
}
