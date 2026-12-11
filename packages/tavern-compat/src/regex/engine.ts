/**
 * OpenTrope Tavern Compatibility Engine — SillyTavern-Compatible Regex Engine
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Regex script compilation, placement/depth/scope filtering, `trimStrings`,
 * `substituteRegex`, and `{{match}}` replacement semantics are adapted from
 * SillyTavern's regex extension engine (AGPL-3.0).
 */

import {
  RegexSubstituteMode,
  type RegexRunOptions,
  type RegexScript,
} from "../types.ts"

const SLASH_REGEX_RE = /^\/([\s\S]+)\/([dgimsuvy]*)$/
const VALID_FLAGS = new Set(["d", "g", "i", "m", "s", "u", "v", "y"])

export function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * Compile a SillyTavern `/pattern/flags` string (or raw pattern fallback) into a `RegExp`.
 * Returns `null` if empty or invalid syntax.
 */
export function compileRegexString(findRegex: string): RegExp | null {
  if (!findRegex || typeof findRegex !== "string") return null
  const trimmed = findRegex.trim()
  if (!trimmed) return null

  try {
    const match = trimmed.match(SLASH_REGEX_RE)
    if (match) {
      const pattern = match[1]
      const rawFlags = match[2] ?? ""
      // Deduplicate and filter flags
      const dedupedFlags = Array.from(
        new Set(rawFlags.split("").filter((ch) => VALID_FLAGS.has(ch))),
      ).join("")
      return new RegExp(pattern, dedupedFlags)
    }
    return new RegExp(findRegex, "g")
  } catch {
    return null
  }
}

function shouldRunScript(script: RegexScript, opts: RegexRunOptions): boolean {
  if (script.disabled) return false

  // Placement filter
  if (
    Array.isArray(script.placement) &&
    script.placement.length > 0 &&
    !script.placement.includes(opts.placement)
  ) {
    return false
  }

  // Edit-time guard
  if (opts.isEdit && script.runOnEdit === false) {
    return false
  }

  // markdownOnly / promptOnly scope filter (SillyTavern semantics)
  const mdOnly = Boolean(script.markdownOnly)
  const prOnly = Boolean(script.promptOnly)
  const isMd = Boolean(opts.isMarkdown)
  const isPr = Boolean(opts.isPrompt)

  if (isPr && !isMd) {
    if (mdOnly && !prOnly) return false
  } else if (isMd && !isPr) {
    if (prOnly && !mdOnly) return false
  } else if (!isMd && !isPr) {
    // Raw/permanent pass: skip scripts scoped strictly to markdown or prompt views
    if (mdOnly || prOnly) return false
  }

  // Depth filter (`depth = 0` is latest message)
  if (opts.depth !== undefined) {
    if (
      typeof script.minDepth === "number" &&
      !Number.isNaN(script.minDepth) &&
      opts.depth < script.minDepth
    ) {
      return false
    }
    if (
      typeof script.maxDepth === "number" &&
      !Number.isNaN(script.maxDepth) &&
      opts.depth > script.maxDepth
    ) {
      return false
    }
  }

  return true
}

function prepareFindRegex(
  rawFindRegex: string,
  substituteMode: number | undefined,
  substituteMacros?: (input: string) => string,
): string {
  if (!substituteMacros || !substituteMode || substituteMode === RegexSubstituteMode.NONE) {
    return rawFindRegex
  }

  const slashMatch = rawFindRegex.trim().match(SLASH_REGEX_RE)
  const applySub = (body: string): string => {
    if (substituteMode === RegexSubstituteMode.ESCAPED) {
      // Substitute only `{{...}}` spans and escape their expanded values
      return body.replace(/\{\{[^{}]+\}\}/g, (token) =>
        escapeRegExp(substituteMacros(token)),
      )
    }
    return substituteMacros(body)
  }

  if (slashMatch) {
    return `/${applySub(slashMatch[1])}/${slashMatch[2]}`
  }
  return applySub(rawFindRegex)
}

function expandReplacementTemplate(
  template: string,
  trimmedMatch: string,
  captures: Array<string | undefined>,
  groups: Record<string, string> | undefined,
): string {
  // First resolve {{match}} (case-insensitive per SillyTavern)
  const withMatch = template.replace(/\{\{match\}\}/gi, () => trimmedMatch)

  // Expand standard JS replacement tokens ($&, $$, $1..$99, $<name>)
  return withMatch.replace(
    /\$(?:\$|&|<([^>]+)>|(\d{1,2}))/g,
    (token, namedGroup: string | undefined, numGroup: string | undefined) => {
      if (token === "$$") return "$"
      if (token === "$&") return trimmedMatch
      if (namedGroup !== undefined) {
        return groups?.[namedGroup] ?? ""
      }
      if (numGroup !== undefined) {
        const idx = Number(numGroup)
        if (idx >= 1 && idx <= captures.length) {
          return captures[idx - 1] ?? ""
        }
        return ""
      }
      return token
    },
  )
}

/**
 * Apply a single SillyTavern RegexScript to `text`.
 */
export function applyRegexScript(
  text: string,
  script: RegexScript,
  opts: RegexRunOptions,
): string {
  if (!text || !shouldRunScript(script, opts)) {
    return text
  }

  const preparedPattern = prepareFindRegex(
    script.findRegex,
    script.substituteRegex,
    opts.substituteMacros,
  )
  const regex = compileRegexString(preparedPattern)
  if (!regex) {
    return text
  }

  const replaceTemplate = script.replaceString ?? ""
  const trimStrings = Array.isArray(script.trimStrings)
    ? script.trimStrings.filter((s) => typeof s === "string" && s.length > 0)
    : []

  const effectiveTemplate = opts.substituteMacros
    ? opts.substituteMacros(replaceTemplate)
    : replaceTemplate

  return text.replace(regex, (fullMatch: string, ...rest: unknown[]) => {
    // Extract positional captures and optional named groups object
    let groups: Record<string, string> | undefined
    const lastArg = rest[rest.length - 1]
    let capturesEnd = rest.length - 2 // trailing offset + input string
    if (lastArg && typeof lastArg === "object" && !Array.isArray(lastArg)) {
      groups = lastArg as Record<string, string>
      capturesEnd = rest.length - 3
    }
    const captures = rest
      .slice(0, Math.max(0, capturesEnd))
      .map((v) => (typeof v === "string" ? v : undefined))

    let trimmed = fullMatch
    for (const needle of trimStrings) {
      trimmed = trimmed.split(needle).join("")
    }

    return expandReplacementTemplate(
      effectiveTemplate,
      trimmed,
      captures,
      groups,
    )
  })
}

/**
 * Run a sequence of SillyTavern RegexScripts in order against `text`.
 */
export function runRegexScripts(
  text: string,
  scripts: RegexScript[],
  opts: RegexRunOptions,
): string {
  if (!text || !scripts || scripts.length === 0) {
    return text
  }
  let current = text
  for (const script of scripts) {
    current = applyRegexScript(current, script, opts)
  }
  return current
}

export interface StripProseNoiseOptions {
  stripThinking?: boolean
  stripLegacyStatus?: boolean
  stripUpdateVariable?: boolean
}

export interface StripProseNoiseResult {
  cleanedText: string
  extractedThinking: string[]
  extractedLegacyStatus: string[]
  extractedUpdateBlocks: string[]
}

const THINKING_BLOCK_RE =
  /<(thinking|think|thought|cot)\b[^>]*>([\s\S]*?)<\/\1>/gi

const UPDATE_VAR_BLOCK_RE =
  /<(UpdateVariable|update)\b[^>]*>([\s\S]*?)<\/\1>/gi

// Matches legacy plain-text status panels like:
// ===【状态面板】=== ... ===  OR  ===【状态栏】=== ... (until next === or EOF)
const LEGACY_STATUS_BLOCK_RE =
  /(?:^|\n)(={2,}\s*[【\[][^】\]\n]{1,30}[】\]]\s*={2,}[\s\S]*?(?:\n={3,}\s*(?=\n|$)|$))/g

/**
 * Strip non-prose artifacts (`<thinking>`, `<UpdateVariable>`, legacy
 * `===【状态面板】===` blocks) from generated chapters while preserving extracted
 * blocks for state settlement and sidebars.
 */
export function stripStatusBlocksAndThinking(
  text: string,
  opts: StripProseNoiseOptions = {},
): StripProseNoiseResult {
  const {
    stripThinking = true,
    stripLegacyStatus = true,
    stripUpdateVariable = true,
  } = opts

  const extractedThinking: string[] = []
  const extractedLegacyStatus: string[] = []
  const extractedUpdateBlocks: string[] = []

  let current = text

  if (stripThinking) {
    current = current.replace(THINKING_BLOCK_RE, (_m, _tag, body: string) => {
      extractedThinking.push(body.trim())
      return ""
    })
  }

  if (stripUpdateVariable) {
    current = current.replace(UPDATE_VAR_BLOCK_RE, (full) => {
      extractedUpdateBlocks.push(full.trim())
      return ""
    })
  }

  if (stripLegacyStatus) {
    current = current.replace(LEGACY_STATUS_BLOCK_RE, (_m, block: string) => {
      extractedLegacyStatus.push(block.trim())
      return "\n"
    })
  }

  const cleanedText = current.replace(/\n{3,}/g, "\n\n").trim()

  return {
    cleanedText,
    extractedThinking,
    extractedLegacyStatus,
    extractedUpdateBlocks,
  }
}
