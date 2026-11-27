# Sources and licences

Charla is a **personal, non-commercial** learning app. Every pack item and audio clip records its
source and licence in the pack data (`source`, `audio[].license`, `audio[].speaker`). Nothing from
commercial courses (Duolingo etc.) is used, and no site is scraped against its terms.

## Spanish (es-419) pack

| Source | What we use | Licence / terms | Notes |
|---|---|---|---|
| [Tatoeba](https://tatoeba.org) sentences | Spanish sentences + English translations | CC BY 2.0 FR | Sentence owner credited per item (`source.author`). |
| Tatoeba audio: **marcelostockle** | ~2,900 native Latin American recordings | CC BY-NC 4.0 | Non-commercial use with attribution. Speaker credited on every clip. |
| Tatoeba audio: **arh** | ≤300 native Spain recordings for "recognize Spain Spanish" | CC BY-NC-ND 3.0 | No derivatives: clips are **transcoded only** (MP3 → AAC); never trimmed, edited or sped up. Slow playback is a runtime player setting. |
| [Wiktionary](https://en.wiktionary.org) via [kaikki.org](https://kaikki.org) (wiktextract) | Glosses, IPA, inflected forms → lemma, register tags, multi-word expressions | CC BY-SA 4.0 | Used for word/chunk items and the offline tap-to-translate dictionary. |
| [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords) (2018, from OpenSubtitles) | Spoken word-frequency ranks | CC BY-SA 4.0 (content) / MIT (code) | |
| [OpenSubtitles](http://www.opensubtitles.org) v2024 via [OPUS](https://opus.nlpl.eu/OpenSubtitles) | **Counts only**: how often each candidate phrase / reduction occurs in 6M subtitle lines | No formal licence; personal/research use; cite *P. Lison and J. Tiedemann (2016), OpenSubtitles2016: Extracting Large Parallel Corpora from Movie and TV Subtitles, LREC 2016* | No subtitle text is shipped in the app. |
| [Piper TTS](https://github.com/rhasspy/piper) voice **es_MX-claude-high** | Synthetic audio where no native recording exists (words, phrases, dialogues, texts) | Apache-2.0 (dataset/model card) | Marked `origin: "tts"` and shown as ▷ (vs ▶ native) in the app. |
| Piper voice **es_MX-ald-medium** | Second synthetic voice (dialogue roles, texts) | Unlicense (dataset) | |
| Charla original content | Units, branching dialogues, reading texts, conversational glue, reductions, false friends | CC0-1.0 | Written for this app; marked `adapted: true`. |

### Not yet used
- **Mozilla Common Voice** (CC0): approved (decision D4); needs a Mozilla Data Collective account and download. It would add many more native Latin American voices.
- **Lingua Libre / Wikimedia Commons** (CC BY-SA / CC0): single-word native pronunciations for minimal-pair drills (Phase 4).

## App runtime assets

| Asset | Licence |
|---|---|
| Whisper base/tiny ONNX (onnx-community, from OpenAI Whisper) | MIT |
| transformers.js | Apache-2.0 |
| ONNX Runtime Web | MIT |
| Svelte, Vite, Workbox/vite-plugin-pwa, Dexie | MIT / MIT / MIT / Apache-2.0 |
