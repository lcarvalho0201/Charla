// Speaking grader (SPEC §5.4): compares a transcript with every accepted answer and returns the best.
// Language-specific normalization (reduced spellings, digits, same-word groups, Whisper's invented
// phrases) comes from the language config, so this file stays language-agnostic.
import type { SpeechConfig } from '../languages'
import { type WordDiff, compareTokens, editDistance, normalize, similar } from './compare'

export type Verdict = 'pass' | 'partial' | 'fail' | 'empty'
export type GradeEngine = 'whisper-base' | 'whisper-tiny' | 'webspeech'

export interface SpeechGrade {
  verdict: Verdict
  score: number // 0–1
  best: string // the accepted answer that matched best
  words: WordDiff[] // alignment against `best`
}

const stripMarks = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Text → comparable tokens: reduced forms and digits expanded, accents optionally stripped, same-word groups merged. */
export function speechTokens(text: string, cfg: SpeechConfig = {}, stripAccents = true): string[] {
  const out: string[] = []
  for (const t of normalize(text, false)) {
    const mapped = cfg.spokenForms?.[t] ?? cfg.numbers?.[t] ?? t
    for (const m of mapped.split(' ')) out.push(stripAccents ? stripMarks(m) : m)
  }
  if (!cfg.sameWord) return out
  const canon = new Map<string, string>()
  for (const group of cfg.sameWord) for (const w of group) canon.set(stripAccents ? stripMarks(w) : w, stripAccents ? stripMarks(group[0]) : group[0])
  return out.map((t) => canon.get(t) ?? t)
}

/** Remove phrases the recognizer invents on silence ("Subtítulos realizados por…"). */
export function removeNoise(tokens: string[], cfg: SpeechConfig = {}, stripAccents = true): string[] {
  let out = tokens
  for (const phrase of cfg.asrNoise ?? []) {
    const p = speechTokens(phrase, {}, stripAccents)
    if (!p.length) continue
    for (let i = 0; i + p.length <= out.length; i++) {
      if (p.every((w, k) => out[i + k] === w)) {
        out = [...out.slice(0, i), ...out.slice(i + p.length)]
        i--
      }
    }
  }
  return out
}

const close = (a: string, b: string) => a === b || (b.length >= 6 && editDistance(a, b) <= 1)

/**
 * Undo recognizer word-boundary slips against the expected words: "de espacio" → "despacio" (heard split)
 * and "porque" → "por que" (heard joined). Only applies when the pieces aren't expected words themselves.
 */
export function rejoin(expected: string[], heard: string[]): string[] {
  const exp = new Set(expected)
  const out: string[] = []
  for (let i = 0; i < heard.length; i++) {
    const a = heard[i]
    const b = heard[i + 1]
    if (b !== undefined && !(exp.has(a) && exp.has(b))) {
      const target = expected.find((t) => close(a + b, t))
      if (target) {
        out.push(target)
        i++
        continue
      }
    }
    if (!exp.has(a)) {
      const k = expected.findIndex((t, j) => j + 1 < expected.length && close(a, t + expected[j + 1]) && (t + expected[j + 1]).length >= 5)
      if (k >= 0) {
        out.push(expected[k], expected[k + 1])
        continue
      }
    }
    out.push(a)
  }
  return out
}

export interface GradeOptions {
  /** any-of keyword groups (role-play): if every group is present, the answer counts as a pass */
  keywords?: string[][]
  engine?: GradeEngine
  cfg?: SpeechConfig
  stripAccents?: boolean
}

/** Pass/partial thresholds; tiny Whisper makes more mistakes of its own, so it gets 0.1 of slack. */
export function thresholds(engine?: GradeEngine): { pass: number; partial: number } {
  const slack = engine === 'whisper-tiny' ? 0.1 : 0
  return { pass: 0.85 - slack, partial: 0.6 - slack }
}

export function gradeSpeech(heard: string, accepted: string[], opts: GradeOptions = {}): SpeechGrade {
  const { cfg = {}, stripAccents = true } = opts
  const h0 = removeNoise(speechTokens(heard, cfg, stripAccents), cfg, stripAccents)
  if (!h0.length) return { verdict: 'empty', score: 0, best: accepted[0] ?? '', words: [] }

  let best: SpeechGrade = { verdict: 'fail', score: -1, best: accepted[0] ?? '', words: [] }
  for (const a of accepted) {
    const e = speechTokens(a, cfg, stripAccents)
    const c = compareTokens(e, rejoin(e, h0))
    if (c.score > best.score) best = { verdict: 'fail', score: c.score, best: a, words: c.words }
  }

  const t = thresholds(opts.engine)
  if (opts.keywords?.length) {
    const hit = (k: string) => {
      const kt = speechTokens(k, cfg, stripAccents)
      return h0.some((_, i) => kt.every((w, j) => h0[i + j] !== undefined && similar(w, h0[i + j])))
    }
    if (opts.keywords.every((group) => group.some(hit))) best.score = Math.max(best.score, t.pass)
  }
  best.score = Math.max(0, Math.min(1, best.score))
  best.verdict = best.score >= t.pass ? 'pass' : best.score >= t.partial ? 'partial' : 'fail'
  return best
}

/**
 * Saying one word of a minimal pair: exact match on the target counts, hearing the other word is a fail
 * (no fuzzy matching: pesar/pensar must stay different).
 */
export function gradeMinimalPair(heard: string, target: string, other: string, cfg: SpeechConfig = {}): SpeechGrade {
  const h = removeNoise(speechTokens(heard, cfg), cfg)
  const [t] = speechTokens(target, cfg)
  const [o] = speechTokens(other, cfg)
  if (!h.length) return { verdict: 'empty', score: 0, best: target, words: [] }
  if (h.includes(t)) return { verdict: 'pass', score: 1, best: target, words: [{ expected: t, heard: t, status: 'match' }] }
  const said = h.includes(o) ? o : h.join(' ')
  return { verdict: 'fail', score: 0, best: target, words: [{ expected: t, heard: said, status: 'substituted' }] }
}
