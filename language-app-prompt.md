# Project: Personal language-learning app (speaking and reading first)

## Goal
Build a personal, offline-first language-learning app for my iPhone 15. It's for a native English speaker who wants to hold real, everyday conversations with ordinary people: ordering food, small talk, asking directions, chatting with neighbors, making plans, handling problems. It is NOT for formal or academic language. Focus mostly on speaking and listening, then reading. Writing gets very little attention.

Before writing any code: interview me about anything unclear, research the technical questions flagged below, then write SPEC.md, CLAUDE.md and a phased build plan for me to approve.

## Platform and technical requirements
- A Progressive Web App installed to the iPhone home screen through Safari. No App Store, no backend, no accounts.
- Works fully offline after install: service worker plus cached content packs.
- All progress is saved on the device in IndexedDB. Call navigator.storage.persist(). Add export/import of progress as a JSON file so I have a backup, because iOS can clear website data.
- Mobile-first UI built for one-handed use on a 6.1" screen. Large tap targets, works in dark mode.
- Keep the stack simple and well supported, for example Vite + TypeScript + a light UI framework. Explain your choice.
- Hosting: free static hosting with HTTPS (GitHub Pages, Netlify or similar), since a PWA and microphone access need HTTPS. Walk me through deploying it and installing it on my phone.

### Research these before deciding (verify current iOS Safari behavior, don't assume)
1. Speech recognition for grading my speaking, OFFLINE, inside an iOS home-screen PWA. Compare on-device Whisper (whisper.cpp WASM or transformers.js; tiny/base multilingual models) against Safari's Web Speech API (does it work offline? which languages?). Weigh accuracy, model size, speed on an iPhone 15 and memory limits. Recommend one, and say what to fall back to when it fails.
2. Audio playback: prefer real recordings by native speakers. Use speechSynthesis with iOS's downloadable offline voices only as a fallback.
3. Storage limits for cached audio and models in iOS Safari, and how to keep each language pack a reasonable size.

## Languages
Western European languages. Build the full system end to end for ONE language first, then add the others using the same data format and pipeline:
1. Spanish (ask me: Latin American or Spain)
2. French
3. Italian
4. Portuguese (ask me: Brazilian or European)
5. German
6. Dutch

Adding a new language should mean running the content pipeline and adding a config file, not rewriting app code.

## Content: real-world data, built at build time
Write scripts (Node or Python, in /pipeline) that download, filter, align and package content into versioned per-language packs (JSON + compressed audio) that ship with the app. The app itself never needs the internet. Check every source's license and record it in SOURCES.md. This is for my personal use only. Don't scrape sites whose terms forbid it, and don't copy Duolingo or other commercial course content.

Candidate sources (check what's current and best):
- Conversational speech patterns and phrases: OpenSubtitles via OPUS (real spoken dialogue: fillers, contractions, informal register), Tatoeba sentence pairs with English translations.
- Frequency and vocabulary: frequency lists built from subtitles (e.g. SUBTLEX, hermitdave/FrequencyWords). Prioritize spoken-frequency vocabulary over textbook vocabulary.
- Native audio: Mozilla Common Voice (CC0), Tatoeba audio, Lingua Libre / Wikimedia Commons word pronunciations.
- Pronunciation and dictionary: Wiktionary extracts (kaikki.org) for IPA, glosses, inflections and offline tap-to-translate. FreeDict if useful.
- Reading material: graded, real or realistic everyday texts: messages, menus, signs, short news, simple stories, social posts. Use real data where you can. Where you must write or adapt text, keep it natural and colloquial, and mark it as adapted.

Filter out vulgar, very rare, archaic or overly formal material unless it's flagged as "useful to recognize."

## Learning design

### Built around conversation, not isolated sentences
- Organize the course around real situations and conversational functions: greeting and introducing yourself, small talk, ordering and paying, asking for and understanding directions, making plans, saying what you like and don't like, telling a short story about your day, asking someone to repeat or slow down, handling misunderstandings, and steering a conversation (keeping it going, changing the subject, ending it politely).
- Teach high-frequency chunks and set phrases ("¿Te importa si…?", "C'est pas grave", "Na ja…") and the conversational glue natives actually use: fillers, reactions, softeners, backchanneling.
- Each unit should end with a branching role-play dialogue where I speak my replies. Accept several valid answers, not one exact script.
- Train listening on real speed and real features (elision, reductions, informal forms), with options to slow the audio down.

### Tailored to a native English speaker
- Use cognates for quick wins, and flag false friends.
- Focus pronunciation work on sounds English speakers find hard (e.g. trilled/tapped r, French nasal vowels and u, German ü/ö/ch, Portuguese nasal diphthongs), with minimal-pair drills.
- Explain grammar briefly, in plain English, only when a conversation needs it.

### Exercise types (rough weighting)
- Speaking ~45%: shadowing, repeat-after-native, answering questions aloud, role-play turns, pronunciation drills with feedback.
- Listening ~25%: comprehension questions on real audio, choosing the right response, dictation-lite (pick the words you heard).
- Reading ~25%: graded passages with tap-to-translate, comprehension questions, reading real-world text types.
- Writing ~5%: only light typing where it reinforces recall.

### Adaptive difficulty (like Duolingo, but transparent)
- Model my ability separately per skill (speaking, listening, reading, vocabulary, grammar points) and per item. Use an Elo-style or IRT-style ability estimate for picking tasks, and FSRS (or SM-2) spaced repetition for reviewing items.
- Update after EVERY task, pass or fail: step difficulty up after a run of successes, ease off and add support (slower audio, hints, word banks) after failures, and bring failed items back sooner.
- Mix new material and review in each session, aiming for roughly 80–85% success.
- Speaking grading: transcribe on the device, compare to the accepted answers with fuzzy and semantic tolerance, and give word-level feedback on what was missed or mispronounced. Never block progress just because recognition failed. Let me self-grade or skip.
- Progress screen: per-skill levels (rough CEFR-style estimates), streak, items due, weak areas.

## Build phases (propose your own if you think it's better)
1. Spec, research findings, architecture, data schema for lessons, items and progress.
2. PWA shell: offline caching, IndexedDB, export/import, deployment to my phone.
3. Content pipeline for language #1 and its first content pack.
4. Core lesson engine with listening and reading exercises.
5. Speaking: recording, on-device recognition, grading, role-play dialogues.
6. Adaptive engine plus spaced repetition plus progress dashboard.
7. Polish, then add the remaining languages through the pipeline.

## Working rules
- Use git and commit after each working step.
- Keep CLAUDE.md updated with the architecture, decisions, and how to run and deploy.
- Write tests for the adaptive and scheduling logic and for pipeline output validation.
- After each phase, tell me exactly how to test it on my iPhone.
- If a requirement turns out to be impractical (e.g. offline speech recognition quality), tell me the trade-off and recommend an alternative. Don't silently drop it.
