// Reactive app state shared by screens. Persistent data lives in IndexedDB (db.ts); this mirrors it.
import { db, getSettings, switchLanguage, updateSettings, type Profile, type Settings } from './db'

export const app = $state<{ ready: boolean; settings: Settings | null; profiles: Profile[] }>({
  ready: false,
  settings: null,
  profiles: [],
})

/** UI-only state. `immersive` hides the tab bar (during a session). */
export const ui = $state({ immersive: false })

export async function refresh(): Promise<void> {
  app.settings = await getSettings(db)
  app.profiles = await db.profiles.toArray()
  app.ready = true
  applyTheme()
}

export async function selectLanguage(code: string): Promise<void> {
  await switchLanguage(db, code)
  await refresh()
}

export async function saveSettings(patch: Partial<Omit<Settings, 'id'>>): Promise<void> {
  app.settings = await updateSettings(db, patch)
  applyTheme()
}

export function activeProfile(): Profile | undefined {
  return app.profiles.find((p) => p.lang === app.settings?.activeLang)
}

function applyTheme(): void {
  const theme = app.settings?.theme ?? 'system'
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}
