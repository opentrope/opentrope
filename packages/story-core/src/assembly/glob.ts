/**
 * @opentrope/story-core — Glob Matching & Specificity Scorer
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Matches model IDs and provider identifiers against wildcard patterns
 * (`*`, `?`, `{a,b}`) and computes deterministic specificity scores so
 * narrower bindings always take precedence over broader wildcards.
 */

function escapeRegexLiteral(ch: string): string {
  return ch.replace(/[.+^$|()[\]\\]/g, "\\$&")
}

/**
 * Compiles a glob expression supporting `*`, `?`, and brace alternations `{a,b}`
 * into a case-insensitive full-string RegExp.
 */
export function compileGlobPattern(pattern: string): RegExp {
  const trimmed = pattern.trim()
  if (!trimmed || trimmed === "*") {
    return /^.*$/i
  }

  let regexStr = "^"
  let i = 0
  while (i < trimmed.length) {
    const ch = trimmed[i]
    if (ch === "*") {
      regexStr += ".*"
      i += 1
    } else if (ch === "?") {
      regexStr += "."
      i += 1
    } else if (ch === "{") {
      const closeIdx = trimmed.indexOf("}", i + 1)
      if (closeIdx !== -1) {
        const inner = trimmed.slice(i + 1, closeIdx)
        const parts = inner
          .split(",")
          .map((part) =>
            part
              .split("")
              .map((c) => (c === "*" ? ".*" : c === "?" ? "." : escapeRegexLiteral(c)))
              .join(""),
          )
        regexStr += `(?:${parts.join("|")})`
        i = closeIdx + 1
      } else {
        regexStr += "\\{"
        i += 1
      }
    } else {
      regexStr += escapeRegexLiteral(ch)
      i += 1
    }
  }
  regexStr += "$"
  return new RegExp(regexStr, "i")
}

export function matchGlob(pattern: string, value: string): boolean {
  return compileGlobPattern(pattern).test(value)
}

/**
 * Computes a deterministic specificity score for ranking competing
 * `(provider_id, model_glob)` bindings:
 * - Exact provider match outranks wildcard provider match
 * - Longer literal character count in `model_glob` outranks shorter patterns
 * - Fewer `*` / `?` wildcards earn a higher precision bonus
 */
export function computeBindingSpecificity(
  providerPattern: string,
  modelGlob: string,
  explicitPriority = 0,
): number {
  const exactProviderBonus =
    providerPattern.includes("*") || providerPattern.includes("?") ? 0 : 10_000

  let literalChars = 0
  let wildcardCount = 0
  for (let i = 0; i < modelGlob.length; i += 1) {
    const ch = modelGlob[i]
    if (ch === "*" || ch === "?") {
      wildcardCount += 1
    } else if (ch !== "{" && ch !== "}" && ch !== ",") {
      literalChars += 1
    }
  }

  const exactModelBonus = wildcardCount === 0 ? 5_000 : 0
  return explicitPriority * 100_000 + exactProviderBonus + exactModelBonus + literalChars * 20 - wildcardCount * 5
}
