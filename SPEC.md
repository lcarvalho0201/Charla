# SPEC — Personal conversational language app ("Charla")

Status: **APPROVED** · 2026-11-18

## 1. Purpose and learner profile

A personal, offline-first PWA for an iPhone 15 that trains **everyday spoken conversation**: speaking and listening first, reading second, writing barely.

Learner profile (from the interview):

| Language | Level | What that means for the pack |
|---|---|---|
| Spanish, Latin American (neutral/Mexican), **es-419** | Semi-fluent. The weak spot is **understanding fast native speech** | Placement test, content spans A2–C1, heavy real-speed listening and shadowing. Spain forms (vosotros, *coger*, *vale*, distinción) tagged `recognize` |
| Portuguese (Brazilian) | **Fluent** | No pack (D1). Used for cognates and false friends |
| Italian | Reads at beginner level, knows basic pronunciation | A1 start, leaning on ES/PT cognates |
| French | Minimal | A0 start |
| German, Dutch | None | A0 start |

Being fluent in Portuguese matters for Spanish: the app flags **PT↔ES false friends and interference** (*exquisito*, *embarazada*, *oficina*, *polvo*, *rato*, *largo*, *apellido*…) as well as EN↔ES ones. The language config can list several known languages, and cognates and false friends are computed against each of them.

Sessions run **10–20 minutes**, so the session planner aims for about 15 minutes by default.

### 1.1 Switch freely between languages, with independent progress
You can pick any installed language at any time from a language switcher on the Home screen (e.g. mostly Italian, with a German lesson now and then). Each language keeps **fully separate progress**: skill ratings, placement result, item states and review queue, unit unlocks, streak, and per-language settings such as playback speed. Switching never resets or mixes progress. Global things are shared: the speech engine choice, theme, daily-minutes goal, the Whisper model download, and one overall "studied any language today" streak shown next to each language's own streak. Language packs are downloaded per language, on demand, and you can remove a pack without deleting its progress. A language appears in the switcher once its pack has been built (packs ship in the order in §10, D2).

## 2. Research findings and decisions

### 2.1 Offline speech recognition (the hardest requirement)

**Safari Web Speech API (`webkitSpeechRecognition`)**
- It exists on iOS Safari (since 14.5), but recognition goes through Apple's servers. Offline it fails with "service not available". The spec's on-device flag (`processLocally`) is not confirmed on iOS Safari. Apple's new on-device SpeechAnalyzer (iOS 26) has no web API and is native-only.
- **Verdict:** not usable as the offline engine. Useful as an **optional online engine**: good accuracy, many languages including es-MX, fr, it, pt-BR, de, nl.

**On-device Whisper**
- *transformers.js with WebGPU.* WebGPU ships in Safari 26 / iOS 26. But open issues report onnxruntime-web and transformers.js doubling memory during model load and iOS killing tabs near the about 2 GB per-tab ceiling. Promising, but unstable on iOS today.
- *whisper.cpp WASM (CPU, SIMD and threads).* Predictable memory use: model size plus a few hundred MB. Models: `tiny` about 31 MB (q5_1) or `base` about 57 MB (q5_1), both multilingual. Threads need `SharedArrayBuffer`, which needs cross-origin isolation (COOP/COEP headers). Reports on iPhone Safari are mixed, so it **must be verified on your phone** before building on it.
- Accuracy: Whisper base handles Spanish well for short, clear utterances. Tiny is noticeably worse on non-English speech. Expected speed on an A16 for a 2–6 s clip is roughly 1–3 s with base and threads. **This has to be measured** (Phase 1 spike).

**Decision (2026-11-27, measured on the iPhone 15):** whisper.cpp on the CPU was too slow (base took 33 s per sentence). The primary engine is **Whisper base "lite" on WebGPU** via transformers.js: fp16 encoder on the GPU plus an 8-bit decoder on one CPU thread, about 95 MB of model files. On the phone it transcribed a 3.4 s sentence in **0.95 s** at 97% accuracy. Building the GPU session takes about 5.5 s per app launch, so it is preloaded when a session starts. Fallbacks: Whisper tiny lite (2.3 s, less accurate) → Web Speech API (online) → self-grade. The original plan below is kept for the record.

**Original recommendation (superseded)**
1. Primary engine: **whisper.cpp WASM, `base` q5_1 multilingual**, run in a Web Worker, language forced to the pack's language, downloaded once and cached. No prompt bias toward the expected answer, so a wrong answer can't be "corrected" into a right one.
2. If base turns out too slow or memory-starved on the device, fall back to **`tiny` q5_1**, with more lenient grading thresholds.
3. If online and you allow it, an optional **Web Speech API** engine (better accuracy, needs a network connection).
4. Always available: **self-grade or skip.** You compare your recording side by side with the native audio and tap "Got it / Close / Missed". Progress is never blocked.

**Honest trade-off: pronunciation feedback.** Whisper gives *word-level* results (missed, extra, substituted words), not phoneme-level pronunciation scores. A substituted word often *does* signal a pronunciation problem (*pero* heard as *perro*), so we report it as "heard X instead of Y". True phoneme scoring would need a separate phoneme recognizer. That is out of scope for v1 (alternative noted in §9). Pronunciation drills get **minimal-pair listening discrimination** plus **record-and-compare playback** plus Whisper word checks.

### 2.2 Audio: native recordings first

Open-licence audio of real-speed, *spontaneous* conversation is scarce. This is the biggest content gap, so the layered plan below is how we fill it:

| Layer | Source | Licence | Use |
|---|---|---|---|
| 1 | **Tatoeba audio** (native speakers recording sentences) | Per recording: CC BY / CC BY-NC / other. **Filter to CC BY, CC BY-SA, CC0 only** | Sentence and chunk audio |
| 2 | **Mozilla Common Voice** Scripted Speech 25.0 es (about 48 GB, CC0, now only via Mozilla Data Collective, needs a free account) | CC0 | Extra sentence audio, many LatAm accents. Pick validated clips with good votes and country/accent metadata |
| 3 | **Lingua Libre / Wikimedia Commons** | Mostly CC BY-SA / CC0 | Single-word pronunciations, minimal pairs |
| 4 | **Build-time neural TTS** (Piper, es_MX voices, MIT engine. Check each voice's licence) | Per voice | Role-play dialogues and adapted texts that have no recording. Marked `tts` in the data. Generated at normal *and* fast speeds |
| 5 | iOS `speechSynthesis` (downloaded enhanced voices, e.g. Paulina) | — | Runtime fallback for any line with no audio file |

The "real speed" goal: Tatoeba and Common Voice are *read* speech, so they're cleaner than real conversation. To train fast listening we (a) add a speed control (0.75×–1.25×, pitch preserved), (b) use the fastest natural recordings for "challenge" items, and (c) teach reductions explicitly (*pa'* = *para*, *'tá* = *está*, *pos* = *pues*, *ta' bueno*) using the subtitle corpus. If you have other recordings you're allowed to use (e.g. your own recordings of conversations), the pipeline can ingest them too.

### 2.3 Storage on iOS
- Home-screen web apps are **exempt from Safari's 7-day eviction of script-writable storage**. Ordinary Safari tabs are not, so **the app must be used from the home-screen icon.**
- `navigator.storage.persist()`: support and behaviour on iOS are inconsistent. We call it, show the result, and **don't rely on it**. The real backup is JSON export/import, with a reminder banner once the last export is more than 7 days old.
- Quota: sources disagree (a "50 MB Cache API" figure appears in places, while WebKit's modern policy is a share of disk). We design for a budget of **≤ 150 MB per language pack plus about 60 MB for the shared Whisper model**, and check `navigator.storage.estimate()` before downloading a pack.
- Pack size budget (Spanish v1): about 4,000 audio clips × about 2.5 s × 32 kbps mono AAC ≈ **40 MB**, plus about 5 MB of JSON (gzip/brotli on the wire). Format: **AAC-LC in .m4a, mono, 32–48 kbps** (plays everywhere on iOS). Opus would be smaller but its iOS support is less certain. Revisit after a device test.

### 2.4 Text sources and licences (full detail in SOURCES.md, created in Phase 3)

| Source | Licence / terms | Use |
|---|---|---|
| OpenSubtitles v2024 via OPUS | No formal licence. Terms: personal/research use, cite Lison & Tiedemann 2016, link opensubtitles.org. **Personal-use only, OK for us.** We ship short mined phrases and frequency data, not whole subtitle files | Chunk mining, reductions, fillers, spoken frequency, EN alignments |
| Tatoeba sentences | CC BY 2.0 FR (some CC0) | Sentence pairs with English, main exercise sentences |
| hermitdave/FrequencyWords (subtitle-based) | MIT code / CC BY-SA 4.0 content | Spoken frequency ranks |
| SUBTLEX-ESP etc. | Research use | Cross-check frequency |
| kaikki.org (wiktextract on en.wiktionary) | CC BY-SA 4.0 (inherited from Wiktionary) | IPA, glosses, inflections, offline tap-to-translate |
| Wikivoyage phrasebooks | CC BY-SA | Situation phrase seeds |
| Self-written/adapted texts (menus, WhatsApp messages, signs) | Ours | Reading. Marked `adapted: true` |

No Duolingo or commercial course content. No scraping of sites whose terms forbid it.

### 2.5 Stack

| Choice | Why |
|---|---|
| **Vite + TypeScript** | Fast, standard, first-class PWA tooling |
| **Svelte 5** | Small runtime (good for phone performance and the offline bundle), little boilerplate, readable components. Preact would also work; Svelte is less code for a solo project |
| **vite-plugin-pwa (Workbox)** | Generates the service worker, precaches the app shell, runtime-caches packs |
| **Dexie (IndexedDB)** | Typed IndexedDB with straightforward migrations and bulk export/import |
| **ts-fsrs** | Maintained FSRS implementation (MIT) for review scheduling |
| **Vitest** | Unit tests for adaptive/scheduling logic and grading |
| **Python 3 pipeline** (`/pipeline`) | Best tooling for corpus work (pandas, rapidfuzz, spaCy for lemmas), and you already have Python. Audio via ffmpeg, TTS via Piper |
| **Netlify** hosting, deployed from GitHub | Can set the **COOP/COEP headers** that whisper.cpp threads need, without the service-worker hack required on GitHub Pages. Free HTTPS, deploy on push. You have both accounts |

Needs installing on your Mac: `brew install node ffmpeg` (Node 22 LTS).

## 3. Architecture

```
┌──────────────── iPhone (home-screen PWA) ────────────────┐
│ UI (Svelte)  ── screens: Home · Session · Role-play ·     │
│                 Progress · Library · Settings             │
│   │                                                       │
│ Session planner ─ Adaptive engine (Elo per skill/item)    │
│   │               └ FSRS scheduler (ts-fsrs)              │
│ Exercise renderers (speak / listen / read / write)        │
│   │                                                       │
│ Speech service ── Worker: whisper.cpp WASM (base/tiny)    │
│   │               ├ Web Speech API (optional, online)     │
│   │               └ Self-grade                            │
│ Grader (normalize → align → fuzzy + accepted variants)    │
│ Audio service (playback rate, recording via MediaRecorder)│
│   │                                                       │
│ Storage: Dexie/IndexedDB (progress, events, settings)     │
│          Cache Storage (packs: JSON + audio, model)       │
│ Service worker: shell precache, pack/model cache-first    │
└───────────────────────────────────────────────────────────┘
         ▲ static files only (Netlify, HTTPS, COOP/COEP)
┌──────── Mac: /pipeline (Python) ─────────┐
│ fetch → filter → align → select → TTS →  │
│ encode → validate → package packs/<lang> │
└──────────────────────────────────────────┘
```

Rules: the app makes **no network calls** at runtime except fetching its own static pack/model files the first time (and the optional Web Speech engine). Everything language-specific lives in `languages/<code>.json` plus the pack, never in app code.

## 4. Data schema

### 4.1 Language config — `languages/es-419.json`
```jsonc
{
  "code": "es-419", "name": "Spanish (Latin America)", "whisperLang": "es",
  "webSpeechLang": "es-MX", "ttsVoiceHints": ["es-MX", "es-US", "es"],
  "knownLanguages": ["en", "pt-BR"],            // for cognates / false friends
  "recognizeVariants": ["es-ES"],               // tagged, not produced
  "normalization": { "stripAccentsForGrading": true, "numbers": "es" },
  "pronunciationFocus": ["r-tap-trill", "pure-vowels", "b-v-lenition", "d-softening", "linking"],
  "packVersion": "1.0.0"
}
```

### 4.2 Pack layout — `public/packs/es-419/1.0.0/`
```
manifest.json      version, sizes, file hashes, source attributions, schemaVersion
items.json         vocab + chunks + sentences
units.json         situations → lessons → exercises (templates)
dialogues.json     branching role-plays
texts.json         reading passages
dict.json          lemma → gloss/IPA/forms (tap-to-translate)
minimal_pairs.json
audio/<hash>.m4a
```

### 4.3 Core types (TypeScript, mirrored by pipeline JSON Schemas in `/schemas`)
```ts
type Skill = 'speaking' | 'listening' | 'reading' | 'vocab' | 'grammar';
type Register = 'neutral' | 'informal' | 'slang' | 'formal';

interface Item {                       // one learnable unit
  id: string;                          // stable: "es-419:chunk:te-importa-si"
  kind: 'word' | 'chunk' | 'sentence' | 'reduction' | 'filler';
  text: string;                        // "¿Te importa si me siento?"
  translations: string[];              // English glosses
  literal?: string;
  audio?: AudioRef[];                  // multiple speakers/speeds
  ipa?: string;
  freqRank?: number;                   // spoken-frequency rank
  cefr: 'A1'|'A2'|'B1'|'B2'|'C1';
  difficulty: number;                  // initial Elo-scale item rating (~800–2000)
  register: Register;
  variant?: 'recognize';               // e.g. Spain-only form
  tags: string[];                      // situation, function, grammar point ids
  cognateOf?: { lang: string; word: string }[];
  falseFriendOf?: { lang: string; word: string; actually: string }[];
  grammarNote?: string;                // ≤ 2 plain-English sentences
  source: SourceRef;                   // {id:'tatoeba', ref:'123456', license:'CC-BY-2.0-FR', author}
  adapted?: boolean;
}

interface AudioRef { file: string; speaker?: string; origin: 'native'|'tts'; speed: 'natural'|'fast'|'slow'; license: string; durationMs: number }

interface Unit { id: string; situation: string; functions: string[]; cefr: string; lessons: Lesson[]; dialogueId: string }
interface Lesson { id: string; itemIds: string[]; grammarPoints?: string[]; textIds?: string[] }

// Exercises are generated at runtime from items + templates, not stored one by one
type ExerciseType =
  | 'shadow' | 'repeat' | 'answer-aloud' | 'roleplay-turn' | 'minimal-pair-say'      // speaking
  | 'listen-comprehension' | 'choose-response' | 'pick-words-heard' | 'minimal-pair-hear' // listening
  | 'read-passage' | 'read-realworld' | 'tap-meaning'                                 // reading
  | 'type-recall';                                                                    // writing

interface Dialogue {                    // branching role-play
  id: string; title: string; setting: string; roles: { npc: string; learner: string };
  start: string;
  nodes: Record<string, DialogueNode>;
}
interface DialogueNode {
  npc: { text: string; audio?: AudioRef; translation: string };
  responses: {                          // learner options
    intent: string;                     // "order a coffee", shown as a hint
    accepted: string[];                 // several valid phrasings
    keywords?: string[][];              // any-of groups for semantic tolerance
    next: string | null;                // null = end of dialogue
  }[];
  fallbackNext?: string;                // NPC asks you to repeat, etc.
}

interface Text { id: string; type: 'message'|'menu'|'sign'|'news'|'story'|'post'; cefr: string; body: string; questions: Question[]; adapted: boolean; source: SourceRef }
```

### 4.4 Progress (IndexedDB via Dexie)
```ts
// Every progress table is keyed by `lang` first: languages never share rows (§1.1).
interface Profile   { lang: string /*PK*/; abilities: Record<Skill, Rating>; placementDone: boolean; unlockedUnits: string[];
                      streak: { current: number; best: number; lastDay: string }; packVersion?: string;
                      prefs: { playbackRate: number; showTranslations: 'always'|'tap'|'never' }; createdAt: string; lastStudiedAt?: string }
interface Rating    { r: number; rd: number }           // Elo rating + uncertainty (Glicko-lite)
interface ItemState { lang: string; itemId: string; /* PK [lang+itemId+skill] */ skill: Skill; rating: Rating; fsrs: FsrsCard; supportLevel: 0|1|2|3; lapses: number; lastSeen: string }
interface Attempt   { id?: number; ts: string; lang: string; itemId: string; exercise: ExerciseType; skill: Skill;
                      outcome: number /*0–1*/; selfGraded: boolean; engine?: 'whisper-base'|'whisper-tiny'|'webspeech'|'self';
                      transcript?: string; latencyMs: number; supportUsed: number }
interface Settings  { activeLang: string; engine: 'auto'|'whisper'|'webspeech'|'self'; theme: 'system'|'light'|'dark';
                      dailyMinutes: number; globalStreak: { current: number; best: number; lastDay: string }; lastExportAt?: string }  // global, single row
```
Export = `{ schemaVersion, exportedAt, settings, profiles, itemStates, attempts }` as a JSON file (Web Share sheet → Files/iCloud Drive), covering all languages. Import validates `schemaVersion`, then replaces or merges per language (newest `lastSeen` wins). The Settings screen also offers "Reset progress for <language>", which touches only that language's rows.

## 5. Learning design

### 5.1 Course structure
Units are situations × functions, each ending in a branching role-play:
1. Greetings, introductions, where you're from · 2. Small talk (weather, work, weekend) · 3. Ordering and paying (café, taquería, restaurant) · 4. Directions and transport · 5. Making plans and invitations · 6. Likes, dislikes, opinions · 7. Telling what happened (past tenses in context) · 8. Repair: "¿Cómo?", "¿Me lo repites más despacio?", misunderstandings · 9. Problems: wrong order, lost item, pharmacy, phone signal · 10. Steering: keeping it going, changing topic, ending politely · then B2+ units (anecdotes, humour, disagreeing politely, fast group-talk listening).

Conversational glue is its own item kind (`filler`): *o sea, este…, pues, bueno, ¿neta?, ¡no manches!, ándale, órale, ¿a poco?, qué padre, ya, ajá, sale*.

For a semi-fluent learner, the **placement test** (about 5 min: adaptive listening plus a few speaking prompts) seeds the skill ratings, and lower units are marked "skippable". Their items stay in the review pool, marked known.

### 5.2 Exercise weighting
Speaking 45 · Listening 25 · Reading 25 · Writing 5. These are defaults; because your weak spot is listening, the planner shifts weight toward the weakest skill by up to ±10 points.

### 5.3 Adaptive engine
- **Ability:** Elo/Glicko-lite rating per skill and per item-skill pair. Predicted success `p = 1 / (1 + 10^((d_item − r_skill)/400))`, with support level lowering the effective difficulty.
- **Update after every attempt:** `r += K·(outcome − p)`. K shrinks as `rd` (uncertainty) shrinks. Outcome is graded 0–1 (partial credit from the grader).
- **Selection:** new items are chosen where `p ∈ [0.70, 0.90]`. The session targets an observed success rate of **80–85%**: if the rolling success rate over the last 8 tasks is above 90%, step difficulty up; below 70%, ease off.
- **Support ladder** (per item): 0 = none → 1 = slower audio (0.8×) → 2 = hints / first letters / word bank → 3 = show text plus translation. Two failures move up one level; three successes move down one.
- **Review:** FSRS card per item-skill. Grade mapping: fail → Again, partial → Hard, pass → Good, fast pass with no support → Easy. Failed items come back **within the same session** (after 3–5 other tasks) and again soon after.
- **Session mix (about 15 min):** due reviews (cap 60%) + new items + one listening "challenge" clip at real speed + a role-play turn when the unit is ready.

### 5.4 Speaking grading
1. Record (MediaRecorder → 16 kHz mono PCM via OfflineAudioContext).
2. Transcribe with the chosen engine.
3. Normalize: lowercase, strip punctuation, optionally strip accents, numerals to words, expand contractions (*pa'*→*para*).
4. Score against every accepted answer: word-level alignment (Levenshtein on tokens) plus character similarity (rapidfuzz-style token-set ratio). For dialogues, also check `keywords` any-of groups for semantic tolerance. Best match wins.
5. Feedback: per-word colouring (✓ matched / ✗ missed / ~ heard as "X"), the native audio, and your own recording to replay.
6. Thresholds (base model): ≥ 0.85 pass, 0.6–0.85 partial, < 0.6 fail. Tiny model: −0.1 on each threshold. **Empty or garbled transcript → "Didn't catch that"** with options: retry · self-grade · skip. Never counted as a fail without your say.

### 5.5 Progress screen
Shows the active language by default, with a selector to view any other language, plus a compact "all languages" overview (level, items due, last studied). Per-skill rough CEFR estimate (rating bands mapped to A1…C1), streak, items due today, weakest situations, items with the most lapses, minutes this week, and backup status.

## 6. Non-functional
- One-handed: primary actions sit in the bottom 40% of the screen, tap targets ≥ 48 px, large mic button, swipe-free core flow.
- Dark mode via `prefers-color-scheme` plus a manual toggle.
- First load ≤ 300 KB of JS (gzipped) excluding the model.
- Accessibility: captions are always available on audio, and text sizes respect Dynamic Type where possible.

## 7. Testing
- Vitest: Elo updates, support ladder, FSRS mapping, session planner mix and target-rate controller, grader normalization and alignment, export/import round-trip.
- Pipeline: JSON Schema validation of every pack file, licence present on every item and audio file, no orphan audio, size budget checks, profanity/rarity filter checks (pytest).
- Device checklist after every phase (in PLAN.md).

## 8. Out of scope (v1)
Accounts, sync, social features, phoneme-level pronunciation scoring, writing-heavy exercises, push notifications.

## 9. Alternatives noted
- **Phoneme-level pronunciation scoring:** a wav2vec2 phoneme CTC model via onnxruntime-web (about 90+ MB per model, unknown iOS stability). Candidate for after v1.
- **If on-device Whisper fails the device spike completely:** use the Web Speech engine when online and self-grade offline. The app still works fully, with weaker automatic feedback offline. Another option: a tiny native wrapper app (Capacitor) to use Apple's on-device SpeechAnalyzer, which leaves "no App Store" behind (sideloading through a free developer account needs re-signing every 7 days).

## 10. Decisions (resolved 2026-11-27)
- **D1:** Portuguese **dropped** (the learner is fluent). PT stays in `knownLanguages` for cognates and false friends.
- **D2:** Order: Spanish → Italian → French → German → Dutch.
- **D3:** App name: **Charla**.
- **D4:** Mozilla Data Collective account approved for Common Voice downloads.
