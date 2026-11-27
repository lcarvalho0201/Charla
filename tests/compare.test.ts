import { describe, expect, it } from 'vitest'
import { compareWords, normalize } from '../src/lib/speech/compare'

describe('normalize', () => {
  it('drops Spanish punctuation, case and (optionally) accents', () => {
    expect(normalize('¿Me lo puedes repetir más despacio?')).toEqual(['me', 'lo', 'puedes', 'repetir', 'mas', 'despacio'])
    expect(normalize('Más', false)).toEqual(['más'])
  })
})

describe('compareWords', () => {
  const expected = '¿Me lo puedes repetir más despacio, por favor?'

  it('scores an exact transcript 100%', () => {
    expect(compareWords(expected, 'Me lo puedes repetir más despacio por favor').score).toBe(1)
  })

  it('tolerates one-letter recognition slips on longer words', () => {
    const c = compareWords(expected, 'me lo puedes repetir mas despasio por favor')
    expect(c.score).toBe(1)
  })

  it('reports missed and substituted words', () => {
    const c = compareWords(expected, 'me puedes repetir menos despacio por favor')
    expect(c.words.find((w) => w.expected === 'lo')!.status).toBe('missed')
    expect(c.words.find((w) => w.expected === 'mas')).toMatchObject({ status: 'substituted', heard: 'menos' })
    expect(c.score).toBeCloseTo(6 / 8)
  })

  it('does not treat short different words as matches (pero vs perro)', () => {
    const c = compareWords('pero no', 'perro no')
    expect(c.words[0].status).toBe('substituted')
  })

  it('penalizes extra words and returns 0 for empty transcripts', () => {
    expect(compareWords('hola', 'hola hola hola').score).toBeCloseTo(0.5)
    expect(compareWords(expected, '').score).toBe(0)
  })
})
