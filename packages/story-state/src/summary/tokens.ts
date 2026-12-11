/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Deterministic CJK/Latin token estimation and budget-safe text truncation.
 */

export type TokenEstimator = (text: string) => number

const CJK_CHAR_REGEX = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/g
const LATIN_WORD_REGEX = /[A-Za-z0-9_]+/g

/**
 * Deterministic token estimator calibrated for mixed Chinese/English narrative text.
 * Monotonic and fast with zero external tokenizer dependencies.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjkMatches = text.match(CJK_CHAR_REGEX)
  const cjkCount = cjkMatches ? cjkMatches.length : 0

  const withoutCjk = text.replace(CJK_CHAR_REGEX, " ")
  const latinMatches = withoutCjk.match(LATIN_WORD_REGEX)
  let latinTokens = 0
  if (latinMatches) {
    for (const word of latinMatches) {
      latinTokens += Math.max(1, Math.ceil(word.length / 4))
    }
  }

  const nonSpaceChars = withoutCjk.replace(/[A-Za-z0-9_\s]/g, "").length
  return Math.max(1, Math.ceil(cjkCount * 0.9 + latinTokens * 1.15 + nonSpaceChars * 0.5))
}

/**
 * Truncates text so that `estimator(result) <= maxTokens`, preferring sentence or
 * paragraph boundaries when possible.
 */
export function truncateToTokenBudget(
  text: string,
  maxTokens: number,
  estimator: TokenEstimator = estimateTokens,
): string {
  if (maxTokens <= 0) return ""
  if (estimator(text) <= maxTokens) return text

  const ellipsis = "…"
  const ellipsisCost = estimator(ellipsis)
  const targetBudget = Math.max(1, maxTokens - ellipsisCost)

  // Binary search on character length for exact monotonic convergence
  let low = 0
  let high = text.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (estimator(text.slice(0, mid)) <= targetBudget) {
      low = mid
    } else {
      high = mid - 1
    }
  }

  let cut = low
  if (cut <= 0) return ""

  // Snap back to a clean sentence/line boundary if within last 25% of the slice
  const slice = text.slice(0, cut)
  const boundaryIdx = Math.max(
    slice.lastIndexOf("。"),
    slice.lastIndexOf("！"),
    slice.lastIndexOf("？"),
    slice.lastIndexOf("\n"),
    slice.lastIndexOf(". "),
  )
  if (boundaryIdx > Math.floor(cut * 0.65)) {
    cut = boundaryIdx + 1
  }

  return `${text.slice(0, cut).trimEnd()}${ellipsis}`
}
