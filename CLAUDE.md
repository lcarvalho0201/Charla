# CLAUDE.md

Personal offline-first PWA for conversational language learning on an iPhone 15. Full spec: `SPEC.md`. Phases: `PLAN.md`. The original brief is in `language-app-prompt.md`.

## Status
Phase: **5 built, awaiting the iPhone test** (adaptive engine, FSRS, placement, dashboard). Phase 4 verified on the iPhone 2026-12-14. Next: Phase 6 (polish, then Italian). Spec approved 2026-11-27. Name: Charla. Languages: es-419 → it → fr → de → nl (Portuguese dropped).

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
- `src/lib/speech/`: `engine.svelte.ts` (warmUp/transcribe/release, crash → tiny fallback) + `gpu.worker.ts` (transformers.js, models from `/models/`, ORT from `/ort/`), `webspeech.ts`, `compare.ts` (word alignment), `grade.ts` (speaking grader: best of accepted answers, keyword groups, rejoin split words, digits/reduced forms/same-word groups and Whisper noise phrases from `speech` in the language config; pass ≥ 0.85, partial ≥ 0.6, tiny −0.1; empty → "didn't catch that"), `listen.ts` (engine chain per Settings: Whisper → Web Speech when online and Whisper failed/chosen → null = self-grade)
- `src/lib/audio/mic.ts`: `MicSession` (one mic grant per speaking session, auto-stop on silence) + `decodeTo16kMono`
- `src/lib/speech/files.ts`: engine file list and pinned model revisions (shared by the app and `prepare-assets.mjs`). `downloadEngine()` / `engineOffline()` in `engine.svelte.ts` store them in the service worker's `whisper` and `ort` caches (transformers.js's own cache is off to avoid a second copy)
- `src/lib/cleanup.ts`: one-time deletion of stale caches (Phase 1 experiments, `transformers-cache`)
- `src/lib/pack.ts`: pack types (mirror the schema), `installPack` (straight into the `packs` cache via cache.addAll; on upgrade, audio already cached under an older version is copied in-cache by hash name, then old versions are deleted), `loadPack`, one shared audio player (`stopAudio` at session end)
- `src/lib/lesson/`: pure, seeded lesson logic: `exercises.ts` (generators + grading for listen-comprehension, choose-response, pick-words-heard, minimal-pair-hear, tap-meaning, read-realworld/passage, type-recall), `pairs.ts` (minimal pairs in linear time; homophones skipped via `soundAlike` in the language config), `session.ts` (planner + `SessionQueue`: missed tasks return 3–5 tasks later, once), `progress.ts` (attempt logging, streaks, per-unit session counts, playback rate), `rng.ts`
- `src/lib/adaptive/`: `rating.ts` (Elo/Glicko-lite: p = 1/(1+10^((d − 80·support − r)/400)), K 64→16 as rd shrinks; support ladder: 2 fails up, 3 passes down; CEFR bands A1 700 … C1 1850), `srs.ts` (ts-fsrs `DefaultScheduler` = FSRS-7, cards stored with ISO dates; fail → Again, partial → Hard, pass → Good, fast unaided → Easy), `record.ts` (`recordAttempt`: one queue so answers never overwrite each other; `recorded()` before finishing a session; `applyPlacement`: seeds ratings, units below the level become skippable and their items become known reviews spread over 3 weeks), `placement.ts` (12 adaptive listening questions corrected for guessing + 4 repeat-aloud, estimates clamped 600–2000), `stats.ts` (dashboard numbers)
- Planner (`session.ts`): due reviews first (cap 60%, any unit, `exerciseFor` picks the task per skill/kind), then unit items ranked by unseen/due and |p − 0.8|; mix shifts up to 10 points toward the weakest skill; `planReserve` + `SessionQueue.adapt()` (last 8 answers > 90% → insert a harder real-speed clip; < 70% → swap the next task for an easier one; 5-task cooldown). Exercises carry `assist` (support level: 1 = 0.8× audio, 2 = first-letter hints, 3 = text shown) and `p`
- `src/lib/dict.ts`: tap-to-translate dictionary, loaded only during a session; `lookup` returns the word's own entry and its lemma's ("pasa" → raisin / pasar)
- `src/screens/Session.svelte` + `src/screens/exercises/*` (ChoiceTask, WordBank, TypeRecall, ReadText, SpeakTask) + `src/components/` (Clip, TapText, Next, MicButton, WordDiff): the lesson runner (tab bar hidden via `ui.immersive`; one MicSession per session; "Can't speak now" drops the remaining speaking tasks and releases the engine)
- `src/screens/RolePlay.svelte`: a unit's branching dialogue spoken end to end (🎭 on Learn)
- `src/screens/Library.svelte`: browse an installed pack (Phase 2 check view)
- `src/screens/`: Home (language switcher, pack install/update, placement prompt, reviews due, skippable units, backup reminder after 7 days, lesson list), Placement, Progress (all-language overview + per-language skills/CEFR, due, week, weakest units, most forgotten, backup), SpeechLab (Phase 1 spike), Settings
- Svelte gotcha: never pass a `$state` object to IndexedDB (proxies can't be cloned): keep a plain copy or use `$state.snapshot`
- `languages/*.json`: one config per language. `packVersion: null` until a pack is built
- `scripts/prepare-assets.mjs`: copies ORT JSPI and asyncify builds into `public/ort/`, and downloads the pinned Whisper lite files (base, plus tiny as fallback) into `public/models/`. Both are gitignored and run on every build
- `tests/`: Vitest (fake-indexeddb)

## Content pipeline (`/pipeline`, Python 3.14 venv)
- Setup: `cd pipeline && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`
- `.venv/bin/python -m charla fetch es-419` downloads sources into `pipeline/raw/` (streams/trims the 3 GB subtitle corpus and the 1.1 GB dictionary).
- `.venv/bin/python -m charla build es-419` writes `public/packs/es-419/<version>/` and sets `packVersion` in `languages/es-419.json`. Intermediate results and the encoded audio cache live in `pipeline/work/` (rebuilds reuse them).
- `.venv/bin/python -m charla validate es-419` and `.venv/bin/python -m pytest` run the JSON Schema (`schemas/pack.schema.json`) and cross-file checks.
- Per-language settings: `pipeline/langs/<code>.yaml` (sources, targets, Spain markers, allowed audio speakers/licences, Piper voices). Hand-written content: `pipeline/content/<code>/` (`glue.yaml`, `reductions.yaml`, `falsefriends.yaml`, `units/*.yaml`).
- **New language = add `languages/<code>.json` + `pipeline/langs/<code>.yaml` + `pipeline/content/<code>/`, then fetch + build.** No app code changes.
- Audio rules: native clips are transcoded only (one source is CC BY-NC-ND); TTS is marked `origin: "tts"`. AAC 32 kbps mono 24 kHz.
- Packs are committed to git (static files Netlify serves); raw data and caches are not.
- macOS python.org builds lack root certs, so the fetcher uses `certifi`.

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
- 2026-11-27 Spanish pack 1.0.0: 6,564 items (3,000 sentences, 2,892 native: 2,592 LatAm by marcelostockle + 300 Spain by arh; 2,995 words; 500 phrases; 56 glue; 13 reductions), 10 units / dialogues / texts. 4.7 MB JSON + 49.6 MB audio. Build about 4 min with a warm cache. Headless: install about 26 s locally; offline browse plus native playback OK.
- Tatoeba gotchas: permissively licensed Spanish audio is almost all non-native; native audio is NC / NC-ND (OK for a personal non-commercial app, credited). `tatoeba.org/audio/download/<id>` takes about 13 s per request; `audio.tatoeba.org/sentences/<lang>/<sentenceId>.mp3` is fast but keyed by sentence (used only when the sentence has one recording).
- 2026-12-06, iPhone: "engine unavailable" in airplane mode. The model files were never guaranteed to be stored (only transformers.js's best-effort cache, and only after an online run). Fix: the service worker caches `/models/` (CacheFirst, `whisper`), and pack download also stores the engine (about 105 MB, with a separate button on Learn). Offline, transformers.js also probes `encoder_model_quantized.onnx` for progress totals; that's best-effort and harmless. Headless check needs `--use-angle=metal` (otherwise shader-f16 is false). Verified offline: built in 0.9 s.
- 2026-12-13 Phase 3: sessions of about 18–20 tasks per unit (listening 60%, reading 25%, typing 10%, plus one real-speed native challenge clip). Headless offline run: 32 attempts logged, streak and unit count updated, no errors. Plans build in under 10 ms; 1,378 minimal pairs found in 10 ms (affix-only pairs like hace/hacer are excluded from the sound drill).
- 2026-12-13 Spanish pack 1.0.1 (dictionary fix): offensive senses are now filtered one by one, not per word ("para" had been dropped entirely because one slang sense is derogatory). Parts of speech are ordered function words first (a → "to"), the last (specific) gloss of nested senses is used, and form → lemma links are kept even when the form has its own entry (verb lemmas win: pasa → pasar). Result: 3,000/3,000 native sentences. The upgrade from 1.0.0 reuses 6,302 cached clips and downloads 308 (headless: 5.4 s). Old pack versions are deleted from git; phones keep them cached until the upgrade.
- Pipeline downloads print progress (`python -u`); the outage stall on 2026-12-13 looked like a hang only because there was no output.
- 2026-12-13 Phase 4: speaking is about 40% of a session (repeat, shadow, answer aloud, minimal-pair say, role-play turns). Headless offline run with a simulated mic saying "Tres de pastor, por favor" (Piper): each turn took about 5 s, of which about 0.5 s is grading after you stop; Whisper wrote "3 de pastor" (digits handled); role-play turn 1 matched and branched, turn 2 was rejected with the closest reply shown. Engine, transcript and selfGraded are logged per attempt.
- 2026-12-14 Phase 5 headless e2e (offline, simulated speaker): placement 16 questions in about 30 s of clicking; two sessions; due reviews served first in session 2; support ladder and "easing off" triggered; dashboard filled; no page errors. Found and fixed: a speech worker that died mid-session stayed "ready" so the next task hung forever. Now a failed or hung (30 s) transcription releases the worker and the next attempt rebuilds it.
- Headless gotcha: Chromium's fake mic plays silence if the `--use-file-for-fake-audio-capture` path is long (the scratchpad path); use a short path like `/private/tmp/x.wav`.
- Headless gotcha: an old persistent test profile stopped serving navigations offline even with a complete precache; a fresh profile works. Use a fresh profile per e2e run.
