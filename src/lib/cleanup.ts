// One-time removal of storage left behind by Phase 1 experiments (about 450 MB on the test phone):
// the whisper.cpp model cache, the old CDN runtime cache, and Whisper variants downloaded from
// Hugging Face that the app no longer uses. Models now come from our own origin.

const DONE_KEY = 'charla.cleanup.v1'

export async function cleanupStaleStorage(): Promise<void> {
  try {
    if (localStorage.getItem(DONE_KEY) || !('caches' in window)) return
    await Promise.all(['models', 'runtime-wasm'].map((name) => caches.delete(name)))
    const tf = await caches.open('transformers-cache')
    for (const req of await tf.keys()) {
      if (new URL(req.url).origin !== location.origin) await tf.delete(req)
    }
    localStorage.setItem(DONE_KEY, new Date().toISOString())
  } catch {
    /* best effort; retried next launch */
  }
}
