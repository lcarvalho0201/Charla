// Word-level comparison of a transcript against an expected sentence.
// Phase 1 version for the speech lab; Phase 4 extends it with multiple accepted answers and keywords (SPEC §5.4).

export interface WordDiff {
  expected: string | null // null = extra word the speaker said
  heard: string | null // null = missed
  status: 'match' | 'missed' | 'substituted' | 'extra'
}

export interface Comparison {
  score: number // 0–1, share of expected words matched (minus a small penalty for extras)
  words: WordDiff[]
}

export function normalize(text: string, stripAccents = true): string[] {
  let t = text.toLowerCase().normalize('NFC')
  if (stripAccents) t = t.normalize('NFD').replace(/[̀-ͯ]/g, '')
  return t
    .replace(/[¿¡.,!?;:"“”«»()[\]\-–—…]/g, ' ')
    .replace(/[’`]/g, "'")
    .split(/\s+/)
    .filter(Boolean)
}

export function similar(a: string, b: string): boolean {
  if (a === b) return true
  // Allow one edit for words of 5+ letters (recognition slips like "despasio").
  // Shorter words stay strict so minimal pairs like pero/perro count as different.
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false
  return editDistance(a, b) <= 1
}

export function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return dp[b.length]
}

/** Token alignment (Levenshtein over words, with fuzzy word equality). */
export function compareWords(expectedText: string, heardText: string, stripAccents = true): Comparison {
  return compareTokens(normalize(expectedText, stripAccents), normalize(heardText, stripAccents))
}

export function compareTokens(e: string[], h: string[]): Comparison {
  const rows = e.length + 1
  const cols = h.length + 1
  const cost: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const sub = cost[i - 1][j - 1] + (similar(e[i - 1], h[j - 1]) ? 0 : 1)
      cost[i][j] = Math.min(sub, cost[i - 1][j] + 1, cost[i][j - 1] + 1)
    }
  }
  const words: WordDiff[] = []
  let i = e.length
  let j = h.length
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + (similar(e[i - 1], h[j - 1]) ? 0 : 1)) {
      const match = similar(e[i - 1], h[j - 1])
      words.unshift({ expected: e[i - 1], heard: h[j - 1], status: match ? 'match' : 'substituted' })
      i--
      j--
    } else if (i > 0 && cost[i][j] === cost[i - 1][j] + 1) {
      words.unshift({ expected: e[i - 1], heard: null, status: 'missed' })
      i--
    } else {
      words.unshift({ expected: null, heard: h[j - 1], status: 'extra' })
      j--
    }
  }
  const matched = words.filter((w) => w.status === 'match').length
  const extras = words.filter((w) => w.status === 'extra').length
  const score = e.length === 0 ? 0 : Math.max(0, (matched - 0.25 * extras) / e.length)
  return { score, words }
}
