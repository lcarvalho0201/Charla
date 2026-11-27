# CLAUDE.md

Personal offline-first PWA for conversational language learning on an iPhone 15. Full spec: `SPEC.md`. Phases: `PLAN.md`. The original brief is in `language-app-prompt.md`.

## Status
Phase: **2 (content pipeline) in progress**. Phase 1 plus the speech groundwork are done. Spec approved 2026-11-27. Name: Charla. Languages: es-419 → it → fr → de → nl (Portuguese dropped).

## Learner
Semi-fluent in Spanish (weak spot: fast native speech). Fluent in Brazilian Portuguese. Beginner Italian. Near-zero French, German, Dutch. Sessions run 10–20 min. Spanish = Latin American (neutral/Mexican), with Spain forms tagged `recognize`.

## Key decisions (see SPEC §2 for reasoning)
- Stack: Vite + TypeScript + Svelte 5, vite-plugin-pwa, Dexie (IndexedDB), ts-fsrs, Vitest. Pipeline in Python under `/pipeline`.
- Hosting: Netlify, deployed from GitHub. `netlify.toml` must set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (needed for whisper.cpp WASM threads).
- Speech recognition: **Whisper base lite on WebGPU** (transformers.js; fp16 encoder on the GPU, q8 decoder on WASM) → tiny lite → Web Speech API (online) → self-grade. Never block progress on recognition. whisper.cpp CPU was rejected (33 s per sentence on the iPhone).
- Audio: native recordings (Tatoeba CC-BY-ish only, Common Voice CC0, Lingua Libre) → build-time Piper TTS (marked `origin: 'tts'`) → runtime speechSynthesis.
- Storage: progress in IndexedDB, packs and model in Cache Storage. Must be used as a home-screen app (exempt from 7-day eviction). `persist()` is called but not relied on. JSON export/import is the real backup.
- Multi-language: the user can switch to any installed language at any time. All progress (ratings, item states, FSRS, unlocks, streak, per-language prefs) is keyed by `lang` and fully independent. Only engine/theme/daily goal/global streak are shared (SPEC §1.1).
- Language-specific data lives only in `languages/<code>.json` and `public/packs/<code>/<version>/`. App code must stay language-agnostic.

## Working rules
- **Lean speech code:** after any change to speech/audio code, review it for memory bloat (duplicate buffers, copies instead of transfers, engines left loaded, unused variants or assets) and streamline before committing.
- Commit after each working step. Keep this file updated (architecture, decisions, run/deploy).
- Tests are required for adaptive/scheduling/grading logic (Vitest) and pipeline output validation (pytest + JSON Schemas in `/schemas`).
- Every content item and audio file carries a `source` with a licence. Record sources in `SOURCES.md`. No commercial course content. No scraping against a site's terms.
- After each phase, write exact iPhone test steps.
- If a requirement proves impractical, state the trade-off and propose an alternative. Never drop it silently.

## Layout
- `src/lib/db.ts`: Dexie schema, per-language profiles (`switchLanguage`, `resetLanguage`)
- `src/lib/backup.ts`: JSON export (share sheet) and import (merge/replace)
- `src/lib/speech/`: `engine.svelte.ts` (warmUp/transcribe/release, crash → tiny fallback) + `gpu.worker.ts` (transformers.js, models from `/models/`, ORT from `/ort/`), `webspeech.ts`, `compare.ts` (word alignment)
- `src/lib/audio/mic.ts`: `MicSession` (one mic grant per speaking session, auto-stop on silence) + `decodeTo16kMono`
- `src/lib/cleanup.ts`: one-time deletion of Phase 1 experiment caches
- `src/screens/`: Home (language switcher), Progress, SpeechLab (Phase 1 spike), Settings
- `languages/*.json`: one config per language. `packVersion: null` until a pack is built
- `scripts/prepare-assets.mjs`: copies ORT JSPI and asyncify builds into `public/ort/`, and downloads the pinned Whisper lite files (base, plus tiny as fallback) into `public/models/`. Both are gitignored and run on every build
- `tests/`: Vitest (fake-indexeddb)

## Run / deploy
- Prereqs: Node 26 and ffmpeg 9 via Homebrew. Repo: https://github.com/lcarvalho0201/Charla
- `npm install`, then `npm run dev`. That serves on the LAN with COOP/COEP headers, but the mic and service worker need HTTPS on the phone, so test on the phone via Netlify.
- `npm test` · `npm run check` · `npm run build`
- Deploy: push to `main` and Netlify runs `npm run build`. Auto-publishing must be enabled in Netlify (Deploys → Start auto publishing). Headers are in `netlify.toml`.

## Findings log
- 2026-11-27, Mac headless Chromium, 5.6 s synthetic es-MX clip: base q5_1 transcribes in about 3.0 s ("más de espacio" for "más despacio"). tiny takes about 2.3 s and is noticeably worse. The grader should re-join split words (Phase 4).
- 2026-11-27, **iPhone 15** (Safari 27.2, 4 threads, WebGPU available), 4.9 s Italian clip: CPU base = 100% accurate but **33 s**. CPU tiny = 83% in 15 s. Web Speech (online) is accurate and fast. Verdict: whisper.cpp on CPU is too slow on iOS.
- 2026-11-27, Mac headless Chromium (Metal): **GPU base transcribes in 275 ms** (vs 3050 ms CPU), same accuracy. GPU tiny 653 ms. Awaiting the iPhone GPU numbers.
- 2026-11-27, iPhone 15: GPU tiny (full) works. **GPU base (full) kills the page** while creating the session after `decoder_model_merged_q4.onnx` (124 MB: q4 leaves the embedding table in fp32). Added the "lite" variant: encoder fp16 on WebGPU plus decoder q8 (54 MB) on WASM. On the Mac, base lite = 0.44 s per sentence. Lab results now persist in localStorage across crashes.
- 2026-11-27 lean pass: removed the whisper.cpp CPU engine (too slow on iOS, and its WASM memory never shrinks, so it inflated memory before GPU runs). The offline precache went from 3.6 MB to 0.77 MB. ORT is self-hosted. Audio is decoded straight to 16 kHz and transferred (not copied) to the worker. One worker per model.
- 2026-11-27, **iPhone 15, 3.4 s Spanish clip:** base lite = 0.95 s transcribe, 97% (session build 5.5 s per launch). tiny lite = 2.3 s, 84%. tiny full = 0.97 s, 84%. JSPI is available on Safari 27.2, so the 17 MB runtime is used. **Base lite chosen.**
- **Speaking-screen contract:** call `warmUp()` when a speaking screen or session opens (the GPU build runs in the background), `mic.record()` auto-stops on silence, `transcribe()` waits for the warm-up if needed and returns null if the engine is unavailable (→ self-grade), and `release()` plus `mic.close()` run on leave. Verified offline in headless Chromium: about 0.5 s from end of speech to grade.
