# CLAUDE.md

Personal offline-first PWA for conversational language learning on an iPhone 15. Full spec: `SPEC.md`. Phases: `PLAN.md`. The original brief is in `language-app-prompt.md`.

## Status
Phase: **0 (setup)**. Spec approved 2026-11-27. Name: Charla. Languages: es-419 → it → fr → de → nl (Portuguese dropped).

## Learner
Semi-fluent in Spanish (weak spot: fast native speech). Fluent in Brazilian Portuguese. Beginner Italian. Near-zero French, German, Dutch. Sessions run 10–20 min. Spanish = Latin American (neutral/Mexican), with Spain forms tagged `recognize`.

## Key decisions (see SPEC §2 for reasoning)
- Stack: Vite + TypeScript + Svelte 5, vite-plugin-pwa, Dexie (IndexedDB), ts-fsrs, Vitest. Pipeline in Python under `/pipeline`.
- Hosting: Netlify, deployed from GitHub. `netlify.toml` must set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (needed for whisper.cpp WASM threads).
- Speech recognition: whisper.cpp WASM `base` q5_1 in a worker → `tiny` fallback → optional online Web Speech API → self-grade. Never block progress on recognition.
- Audio: native recordings (Tatoeba CC-BY-ish only, Common Voice CC0, Lingua Libre) → build-time Piper TTS (marked `origin: 'tts'`) → runtime speechSynthesis.
- Storage: progress in IndexedDB, packs and model in Cache Storage. Must be used as a home-screen app (exempt from 7-day eviction). `persist()` is called but not relied on. JSON export/import is the real backup.
- Multi-language: the user can switch to any installed language at any time. All progress (ratings, item states, FSRS, unlocks, streak, per-language prefs) is keyed by `lang` and fully independent. Only engine/theme/daily goal/global streak are shared (SPEC §1.1).
- Language-specific data lives only in `languages/<code>.json` and `public/packs/<code>/<version>/`. App code must stay language-agnostic.

## Working rules
- Commit after each working step. Keep this file updated (architecture, decisions, run/deploy).
- Tests are required for adaptive/scheduling/grading logic (Vitest) and pipeline output validation (pytest + JSON Schemas in `/schemas`).
- Every content item and audio file carries a `source` with a licence. Record sources in `SOURCES.md`. No commercial course content. No scraping against a site's terms.
- After each phase, write exact iPhone test steps.
- If a requirement proves impractical, state the trade-off and propose an alternative. Never drop it silently.

## Run / deploy
_(filled in during Phase 1)_ Prereqs: Node 26 and ffmpeg 9 via Homebrew (installed). Repo: https://github.com/lcarvalho0201/Charla (deployed via Netlify).
