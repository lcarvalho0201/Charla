import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { gradeMinimalPair, gradeSpeech, rejoin, removeNoise, speechTokens, thresholds } from '../src/lib/speech/grade'

const es = JSON.parse(readFileSync('languages/es-419.json', 'utf8'))
const cfg = es.speech

describe('speech normalization', () => {
  it('expands reduced forms and digits, merges same-word groups', () => {
    expect(speechTokens("Voy pa' la casa", cfg)).toEqual(['voy', 'para', 'la', 'casa'])
    expect(speechTokens('Me da 2 de pastor', cfg)).toEqual(['me', 'da', 'dos', 'de', 'pastor'])
    expect(speechTokens('una', cfg)).toEqual(speechTokens('un', cfg))
  })

  it('removes phrases Whisper invents on silence', () => {
    const t = speechTokens('Hola. Subtítulos realizados por la comunidad de Amara.org', cfg)
    expect(removeNoise(t, cfg)).toEqual(['hola'])
  })

  it('rejoins split words and splits joined ones against the expected text', () => {
    expect(rejoin(['mas', 'despacio'], ['mas', 'de', 'espacio'])).toEqual(['mas', 'despacio'])
    expect(rejoin(['por', 'que', 'no'], ['porque', 'no'])).toEqual(['por', 'que', 'no'])
    // real words in the expected sentence are never merged
    expect(rejoin(['de', 'la', 'casa'], ['de', 'la', 'casa'])).toEqual(['de', 'la', 'casa'])
  })
})

describe('gradeSpeech', () => {
  it('passes an exact answer and ignores punctuation, case and accents', () => {
    const g = gradeSpeech('me lo puedes repetir mas despacio por favor', ['¿Me lo puedes repetir más despacio, por favor?'], { cfg })
    expect(g.verdict).toBe('pass')
    expect(g.score).toBe(1)
  })

  it('forgives the "más de espacio" recognizer slip', () => {
    expect(gradeSpeech('Más de espacio, por favor.', ['Más despacio, por favor.'], { cfg }).score).toBe(1)
  })

  it('picks the best of several accepted answers', () => {
    const g = gradeSpeech('¿Qué me recomienda?', ['Tres de pastor, por favor.', '¿Qué me recomienda?'], { cfg })
    expect(g.best).toBe('¿Qué me recomienda?')
    expect(g.verdict).toBe('pass')
  })

  it('accepts digits for number words', () => {
    expect(gradeSpeech('Me da 3 de pastor', ['Me da tres de pastor'], { cfg }).verdict).toBe('pass')
  })

  it('partial and fail bands; minimal pairs stay distinct', () => {
    expect(gradeSpeech('me trae la cuenta', ['¿Me trae la cuenta, por favor?'], { cfg }).verdict).toBe('partial')
    expect(gradeSpeech('buenos días', ['¿Me trae la cuenta, por favor?'], { cfg }).verdict).toBe('fail')
    expect(gradeSpeech('pero', ['perro'], { cfg }).verdict).toBe('fail')
  })

  it('keyword groups let a different but valid phrasing pass (role-play)', () => {
    const accepted = ['Tres de pastor, por favor.']
    const keywords = [['pastor'], ['tres', 'dos', 'cuatro']]
    const g = gradeSpeech('Quiero cuatro tacos al pastor', accepted, { cfg, keywords })
    expect(g.verdict).toBe('pass')
    expect(gradeSpeech('Quiero tacos', accepted, { cfg, keywords }).verdict).not.toBe('pass')
  })

  it('empty or noise-only transcripts are "empty", never a fail', () => {
    expect(gradeSpeech('', ['hola'], { cfg }).verdict).toBe('empty')
    expect(gradeSpeech('[Música]', ['hola'], { cfg }).verdict).toBe('empty')
    expect(gradeSpeech('Gracias por ver el video.', ['hola'], { cfg }).verdict).toBe('empty')
  })

  it('tiny model gets 0.1 slack', () => {
    expect(thresholds('whisper-tiny').pass).toBeCloseTo(0.75)
    const g = gradeSpeech('me trae la cuenta por', ['¿Me trae la cuenta, por favor?'], { cfg, engine: 'whisper-tiny' })
    expect(g.verdict).toBe('pass')
  })
})

describe('gradeMinimalPair', () => {
  it('needs the exact target word; the other word of the pair fails', () => {
    expect(gradeMinimalPair('Perro.', 'perro', 'pero', cfg).verdict).toBe('pass')
    expect(gradeMinimalPair('pero', 'perro', 'pero', cfg)).toMatchObject({ verdict: 'fail', words: [{ heard: 'pero' }] })
    expect(gradeMinimalPair('pensar', 'pesar', 'pensar', cfg).verdict).toBe('fail')
    expect(gradeMinimalPair('', 'pesar', 'pensar', cfg).verdict).toBe('empty')
  })
})
