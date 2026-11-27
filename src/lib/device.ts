// Device and storage diagnostics (SPEC §2.3).

export interface StorageInfo {
  persisted: boolean | null
  usage: number | null
  quota: number | null
}

export async function requestPersistence(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist())
  } catch {
    return null
  }
}

export async function storageInfo(): Promise<StorageInfo> {
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted().catch(() => null) : null
  const est = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null
  return { persisted, usage: est?.usage ?? null, quota: est?.quota ?? null }
}

/** True when launched from the home-screen icon (exempt from Safari's 7-day storage eviction). */
export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function formatBytes(n: number | null): string {
  if (n == null) return '—'
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}
