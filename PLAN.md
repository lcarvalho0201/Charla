# Build plan (approved 2026-11-27)

Each phase ends with a git commit (or several), green tests, and an **iPhone test checklist**. I stop after each phase for you to test.

## Phase 0 — Setup (about 15 min, you plus me)
- `brew install node ffmpeg`, then `git init`, a GitHub repo, and the Netlify site linked to it.
- **iPhone test:** none.

## Phase 1 — PWA shell, plus the speech-recognition spike *(moved earlier, because the riskiest assumption should be tested first)*
- Vite + Svelte + TS app, vite-plugin-pwa, manifest and icons, dark mode, bottom-tab navigation.
- Dexie DB with every progress table keyed by `lang` from day one (SPEC §1.1), `storage.persist()` and `estimate()` display, JSON export (share sheet) and import.
- `netlify.toml` with COOP/COEP headers. Deploy.
- **Spike screen:** record 5 s → whisper.cpp WASM (tiny and base) → show transcript, load time, inference time, `crossOriginIsolated`, memory notes. Also a test of the Web Speech API online and offline, and of `speechSynthesis` voices.
- **iPhone test:** install from Safari (Share → Add to Home Screen). Open it in airplane mode. Export a backup to Files. Run the spike in Spanish with both models and send me the timings.
- **Decision gate:** confirm or change the speech engine (SPEC §2.1) based on real numbers.

## Phase 2 — Content pipeline + Spanish pack v1
- `/pipeline` (Python): fetch Tatoeba, OPUS OpenSubtitles es-en, FrequencyWords, kaikki Spanish, Lingua Libre, a Common Voice subset → filter (profanity, rarity, archaic, formal, with "recognize" flags) → mine chunks, fillers and reductions from subtitles → align EN translations → choose audio (licence filter) → Piper TTS for gaps → encode AAC → build units, dialogues, texts → validate against JSON Schemas → write `public/packs/es-419/1.0.0/`.
- SOURCES.md with every licence. pytest validators.
- Hand-review pass: role-play dialogues and adapted reading texts (I draft them, you skim a sample).
- **iPhone test:** Library screen shows the pack, downloads it, works offline. Spot-check audio playback.

## Phase 3 — Lesson engine: listening and reading ✅ verified on iPhone 2026-12-13
- Session runner, exercise renderers (listen-comprehension, choose-response, pick-words-heard, minimal-pair-hear, read-passage with tap-to-translate, read-realworld, type-recall), audio speed control, attempt logging.
- **iPhone test:** run a 10-minute session in airplane mode. Tap words in a passage. Use the speed slider.

## Phase 4 — Speaking and role-play ✅ verified on the iPhone 2026-12-14
- Recorder, speech service (engine chain from Phase 1), grader with word-level feedback, self-grade/skip, shadowing, repeat, answer-aloud, minimal-pair-say, branching role-play player.
- **iPhone test:** a full café role-play spoken end to end, with varied phrasings. Force a recognition failure (whisper while covering the mic) and confirm you can self-grade.

## Phase 5 — Adaptive engine, FSRS, progress (built 2026-12-14, awaiting the iPhone test)
- Elo/Glicko-lite ratings, support ladder, FSRS scheduling, session planner (80–85% target), placement test, progress dashboard, backup reminder.
- Vitest suite for all of it.
- **iPhone test:** take the placement test, run three sessions, and check that ratings and due counts change. Export, delete the app, reinstall, import, and confirm progress returns.

## Phase 6 — Polish, then more languages
- Performance, onboarding, haptics, edge cases. Then Italian → French → German → Dutch, each by adding `languages/<code>.json` and running the pipeline. Language-specific pronunciation drills (French nasals and /y/, German ü/ö/ch, Dutch g/ui…).
- **iPhone test:** do an Italian session, switch to German and do one, then switch back. Italian ratings, due items and streak should be unchanged, and German should have its own. Reset German and confirm Italian is untouched.
