// Language registry. Each language is a config file in /languages; app code never hard-codes a language.

export interface SpeechConfig {
  /** spoken/reduced spellings → standard form, applied to expected and heard text alike ("pa'" → "para") */
  spokenForms?: Record<string, string>
  /** digits → words; Whisper often writes "2" for "dos" */
  numbers?: Record<string, string>
  /** groups of words graded as the same word ("un"/"uno"/"una") */
  sameWord?: string[][]
  /** phrases Whisper invents on silence or noise; removed before grading */
  asrNoise?: string[]
}

export interface LanguageConfig {
  code: string
  name: string
  region: string
  flag: string
  whisperLang: string
  webSpeechLang: string
  ttsVoiceHints: string[]
  knownLanguages: string[]
  recognizeVariants: string[]
  normalization: { stripAccentsForGrading: boolean }
  /** spelling pairs that sound identical (e.g. b/v in Spanish); minimal-pair drills skip words that differ only by these */
  soundAlike?: [string, string][]
  /** speech grading normalization (see speech/grade.ts) */
  speech?: SpeechConfig
  pronunciationFocus: string[]
  sampleSentence: string
  /** null until the content pipeline has built a pack for this language */
  packVersion: string | null
}

const modules = import.meta.glob<LanguageConfig>('/languages/*.json', { eager: true, import: 'default' })

// Course order (SPEC §10, D2)
const ORDER = ['es-419', 'it', 'fr', 'de', 'nl']

export const LANGUAGES: LanguageConfig[] = Object.values(modules).sort(
  (a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code),
)

export function getLanguage(code: string): LanguageConfig | undefined {
  return LANGUAGES.find((l) => l.code === code)
}
