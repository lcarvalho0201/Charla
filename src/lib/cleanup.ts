// One-time removal of storage left behind by Phase 1 experiments (about 450 MB on the test phone):
// the whisper.cpp model cache, the old CDN runtime cache, and Whisper variants downloaded from
// Hugging Face that the app no longer uses. Models now come from our own origin.
// v2: transformers.js's own cache is off (the service worker's "whisper" cache holds the models),
// so its copies are dropped.

const DONE_KEY = 'charla.cleanup.v2'

export async function cleanupStaleStorage(): Promise<void> {
  try {
    if (localStorage.getItem(DONE_KEY) || !('caches' in window)) return
    await Promise.all(['models', 'runtime-wasm', 'transformers-cache'].map((name) => caches.delete(name)))
    localStorage.setItem(DONE_KEY, new Date().toISOString())
  } catch {
    /* best effort; retried next launch */
  }
}
