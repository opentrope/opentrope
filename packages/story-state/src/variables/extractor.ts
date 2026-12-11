/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Inline <UpdateVariable> / <update> / JSON Patch extractor and legacy status block detector.
 */

import {
  jsonPatchOperationSchema,
  type InlinePatchExtractionResult,
  type JsonPatchOperation,
  type JsonValue,
  type VariableTree,
} from "../types.ts"
import { isPlainObject, toJsonValue } from "./clone.ts"
import { sanitizeRelaxedJson } from "./initvar.ts"
import { dotPathToJsonPointer, getVariableByPath, hasVariablePath } from "./path.ts"

const INLINE_TAG_PATTERNS: RegExp[] = [
  /<UpdateVariable\b[^>]*>([\s\S]*?)<\/UpdateVariable>/gi,
  /<update\b[^>]*>([\s\S]*?)<\/update>/gi,
  /<JsonPatch\b[^>]*>([\s\S]*?)<\/JsonPatch>/gi,
  /<json_patch\b[^>]*>([\s\S]*?)<\/json_patch>/gi,
  /```(?:json-?patch)\s*\n([\s\S]*?)```/gi,
]

const LEGACY_STATUS_BLOCK_PATTERNS: RegExp[] = [
  // Paired banner blocks: ===【状态面板】=== ... ===【/状态面板】=== or ===【状态面板】=== ... ======
  /={3,}【[^】\n]+】={3,}[\s\S]*?(?:={3,}【\/[^】\n]+】={3,}|={6,}(?=\s*(?:\n|$)))/g,
  // Single header block followed by indented/key-value lines ending at blank line or EOF:
  /={3,}【[^】\n]+】={3,}\n(?:(?!\n\n)[^\n]+\n?)+/g,
  // Dashed banner status blocks: ---【状态】--- ... ------
  /-{3,}【[^】\n]+】-{3,}[\s\S]*?(?:-{3,}【\/[^】\n]+】-{3,}|-{6,}(?=\s*(?:\n|$)))/g,
  // XML legacy status panels
  /<status(?:_panel)?\b[^>]*>[\s\S]*?<\/status(?:_panel)?>/gi,
]

function parsePatchArrayCandidate(candidate: unknown): JsonPatchOperation[] | null {
  let rawList: unknown[] | null = null
  if (Array.isArray(candidate)) {
    rawList = candidate
  } else if (isPlainObject(candidate)) {
    const wrapped = candidate.patches ?? candidate.patch ?? candidate.operations
    if (Array.isArray(wrapped)) {
      rawList = wrapped
    }
  }
  if (!rawList) return null

  const validated: JsonPatchOperation[] = []
  for (const item of rawList) {
    const parsed = jsonPatchOperationSchema.safeParse(item)
    if (!parsed.success) {
      return null
    }
    validated.push(parsed.data)
  }
  return validated
}

function splitTopLevelArgs(argString: string): string[] {
  const args: string[] = []
  let current = ""
  let depthParen = 0
  let depthBracket = 0
  let depthBrace = 0
  let inString = false
  let quote = ""

  for (let i = 0; i < argString.length; i++) {
    const ch = argString[i]
    if (inString) {
      current += ch
      if (ch === "\\" && i + 1 < argString.length) {
        current += argString[i + 1]
        i++
        continue
      }
      if (ch === quote) {
        inString = false
      }
      continue
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inString = true
      quote = ch
      current += ch
      continue
    }
    if (ch === "(") depthParen++
    else if (ch === ")") depthParen--
    else if (ch === "[") depthBracket++
    else if (ch === "]") depthBracket--
    else if (ch === "{") depthBrace++
    else if (ch === "}") depthBrace--

    if (ch === "," && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      args.push(current.trim())
      current = ""
      continue
    }
    current += ch
  }
  if (current.trim().length > 0) {
    args.push(current.trim())
  }
  return args
}

function quoteUnquotedObjectKeys(jsObjLiteral: string): string {
  // Replace unquoted identifier/CJK keys after `{` or `,` while preserving quoted strings
  let out = ""
  let i = 0
  const len = jsObjLiteral.length
  let inStr = false
  let quote = ""

  while (i < len) {
    const ch = jsObjLiteral[i]
    if (inStr) {
      out += ch
      if (ch === "\\" && i + 1 < len) {
        out += jsObjLiteral[i + 1]
        i += 2
        continue
      }
      if (ch === quote) inStr = false
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      inStr = true
      quote = ch
      out += ch
      i++
      continue
    }
    if (ch === "{" || ch === ",") {
      out += ch
      i++
      // Consume whitespace
      while (i < len && /\s/.test(jsObjLiteral[i])) {
        out += jsObjLiteral[i]
        i++
      }
      // If an unquoted key follows before `:`, wrap it in double quotes
      if (i < len && jsObjLiteral[i] !== '"' && jsObjLiteral[i] !== "'" && jsObjLiteral[i] !== "}" && jsObjLiteral[i] !== "]") {
        let keyEnd = i
        while (
          keyEnd < len &&
          /[A-Za-z0-9_$\u4e00-\u9fff-]/.test(jsObjLiteral[keyEnd])
        ) {
          keyEnd++
        }
        let colonPos = keyEnd
        while (colonPos < len && /\s/.test(jsObjLiteral[colonPos])) {
          colonPos++
        }
        if (keyEnd > i && colonPos < len && jsObjLiteral[colonPos] === ":") {
          const rawKey = jsObjLiteral.slice(i, keyEnd)
          out += JSON.stringify(rawKey)
          i = keyEnd
          continue
        }
      }
      continue
    }
    out += ch
    i++
  }
  return out
}

function parseJsLiteral(expr: string): JsonValue {
  const trimmed = expr.trim()
  if (trimmed === "null" || trimmed === "undefined") return null
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed)
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed
      .slice(1, -1)
      .replace(/\\'/g, "'")
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
  }
  if (trimmed.startsWith("`") && trimmed.endsWith("`")) {
    return trimmed.slice(1, -1)
  }
  const normalized = quoteUnquotedObjectKeys(
    sanitizeRelaxedJson(trimmed).replace(
      /'([^'\\]*(?:\\.[^'\\]*)*)'/g,
      (_m, inner: string) => JSON.stringify(inner.replace(/\\'/g, "'")),
    ),
  )
  return toJsonValue(JSON.parse(normalized))
}

function normalizeMvuPath(rawPath: string, currentTree?: VariableTree): string {
  const trimmed = rawPath.trim()
  if (trimmed.startsWith("/")) {
    return trimmed
  }
  // If currentTree wraps data inside `stat_data` and path omits `stat_data.`, preserve exact tree layout
  if (
    currentTree &&
    isPlainObject(currentTree.stat_data) &&
    !trimmed.startsWith("stat_data.") &&
    trimmed !== "stat_data" &&
    !Object.prototype.hasOwnProperty.call(currentTree, trimmed.split(/[.[]/, 1)[0])
  ) {
    return dotPathToJsonPointer(`stat_data.${trimmed}`)
  }
  return dotPathToJsonPointer(trimmed)
}

/**
 * Parses MVU imperative statements inside `<UpdateVariable>` blocks such as:
 * - `_.set('stat_data.角色.生命值', 80)`
 * - `_.add('stat_data.角色.金币', 50)`
 * - `_.unset('stat_data.临时状态')`
 * - `_.assign('stat_data.角色', { 状态: '受伤' })`
 * - `_.insert('stat_data.背包', '青铜钥匙')`
 */
function parseMvuImperativeStatements(
  blockBody: string,
  currentTree?: VariableTree,
): { ops: JsonPatchOperation[]; warnings: string[] } {
  const ops: JsonPatchOperation[] = []
  const warnings: string[] = []
  // Strip optional <Analysis>...</Analysis> commentary blocks inside <UpdateVariable>
  const cleaned = blockBody.replace(/<Analysis\b[^>]*>[\s\S]*?<\/Analysis>/gi, "")

  const callRegex = /_\.(set|unset|assign|add|insert|remove)\s*\(/g
  let match: RegExpExecArray | null

  while ((match = callRegex.exec(cleaned)) !== null) {
    const fnName = match[1]
    const argsStart = match.index + match[0].length
    let depth = 1
    let inStr = false
    let quote = ""
    let pos = argsStart

    while (pos < cleaned.length && depth > 0) {
      const ch = cleaned[pos]
      if (inStr) {
        if (ch === "\\" && pos + 1 < cleaned.length) {
          pos += 2
          continue
        }
        if (ch === quote) inStr = false
      } else {
        if (ch === '"' || ch === "'" || ch === "`") {
          inStr = true
          quote = ch
        } else if (ch === "(") {
          depth++
        } else if (ch === ")") {
          depth--
        }
      }
      pos++
    }

    if (depth !== 0) {
      warnings.push(`Unclosed _.${fnName}(...) call in inline update block`)
      continue
    }

    const argsRaw = cleaned.slice(argsStart, pos - 1)
    const args = splitTopLevelArgs(argsRaw)
    if (args.length === 0) {
      continue
    }

    try {
      const targetPathRaw = String(parseJsLiteral(args[0]))
      const pointer = normalizeMvuPath(targetPathRaw, currentTree)

      if (fnName === "set" && args.length >= 2) {
        // Supports both _.set(path, newVal) and MVU 3-arg _.set(path, oldVal, newVal)
        const newValExpr = args.length >= 3 ? args[2] : args[1]
        const value = parseJsLiteral(newValExpr)
        const exists = currentTree ? hasVariablePath(currentTree, pointer, true) : false
        ops.push({ op: exists ? "replace" : "add", path: pointer, value })
      } else if (fnName === "unset") {
        ops.push({ op: "remove", path: pointer })
      } else if (fnName === "assign" && args.length >= 2) {
        const assignVal = parseJsLiteral(args[1])
        if (isPlainObject(assignVal)) {
          for (const [k, v] of Object.entries(assignVal)) {
            const childPtr = `${pointer}/${k.replace(/~/g, "~0").replace(/\//g, "~1")}`
            const exists = currentTree ? hasVariablePath(currentTree, childPtr, true) : false
            ops.push({ op: exists ? "replace" : "add", path: childPtr, value: v })
          }
        } else {
          ops.push({ op: "add", path: pointer, value: assignVal })
        }
      } else if (fnName === "add" && args.length >= 2) {
        const delta = parseJsLiteral(args[1])
        const existing = currentTree ? getVariableByPath(currentTree, pointer, { strict: true }) : undefined
        if (typeof existing === "number" && typeof delta === "number") {
          ops.push({ op: "replace", path: pointer, value: existing + delta })
        } else if (Array.isArray(existing)) {
          ops.push({ op: "add", path: `${pointer}/-`, value: delta })
        } else {
          ops.push({ op: "add", path: pointer, value: delta })
        }
      } else if (fnName === "insert" && args.length >= 2) {
        const value = parseJsLiteral(args[1])
        ops.push({ op: "add", path: `${pointer}/-`, value })
      } else if (fnName === "remove") {
        if (args.length >= 2 && currentTree) {
          const existing = getVariableByPath(currentTree, pointer, { strict: true })
          const needle = parseJsLiteral(args[1])
          if (Array.isArray(existing)) {
            const idx = existing.findIndex((item) => JSON.stringify(item) === JSON.stringify(needle))
            if (idx !== -1) {
              ops.push({ op: "remove", path: `${pointer}/${idx}` })
            }
          } else {
            ops.push({ op: "remove", path: pointer })
          }
        } else {
          ops.push({ op: "remove", path: pointer })
        }
      }
    } catch (err) {
      warnings.push(
        `Failed to parse _.${fnName}(${argsRaw}): ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  return { ops, warnings }
}

function parseBlockBody(
  body: string,
  currentTree?: VariableTree,
): { ops: JsonPatchOperation[]; warnings: string[] } {
  const warnings: string[] = []
  let trimmed = body
    .replace(/<Analysis\b[^>]*>[\s\S]*?<\/Analysis>/gi, "")
    .trim()

  if (!trimmed) {
    return { ops: [], warnings }
  }

  // Unwrap fenced JSON inside XML tags
  const fence = trimmed.match(/```(?:json|json-?patch|jsonc)?\s*\n([\s\S]*?)```/i)
  if (fence) {
    trimmed = fence[1].trim()
  }

  // 1. Try RFC 6902 JSON Patch array or { patches: [...] }
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(sanitizeRelaxedJson(trimmed))
      const ops = parsePatchArrayCandidate(parsed)
      if (ops) {
        return { ops, warnings }
      }
    } catch (err) {
      // Might be JS/MVU syntax or malformed JSON; record warning if imperative parse also yields nothing
      warnings.push(`JSON parse note: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 2. Try MVU imperative syntax (_.set / _.unset / _.assign / _.add / _.insert / _.remove)
  const imperative = parseMvuImperativeStatements(trimmed, currentTree)
  if (imperative.ops.length > 0) {
    return imperative
  }

  return { ops: [], warnings: [...warnings, ...imperative.warnings] }
}

/**
 * Extracts inline RFC 6902 JSON Patches / MVU update tags (`<UpdateVariable>`, `<update>`,
 * `<JsonPatch>`, fenced `json-patch`) and detects legacy `===【...】===` plain-text status blocks.
 * Returns normalized prose with inline patch tags and legacy status blocks stripped.
 */
export function extractInlinePatches(
  rawText: string,
  options?: { currentTree?: VariableTree; stripLegacyStatusBlocks?: boolean },
): InlinePatchExtractionResult {
  const patches: JsonPatchOperation[] = []
  const rawBlocks: string[] = []
  const parseWarnings: string[] = []

  // Collect all inline tag matches with exact spans so blocks are processed in document order
  const matches: Array<{ start: number; end: number; fullMatch: string; innerBody: string }> = []
  for (const pattern of INLINE_TAG_PATTERNS) {
    pattern.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = pattern.exec(rawText)) !== null) {
      matches.push({
        start: m.index,
        end: m.index + m[0].length,
        fullMatch: m[0],
        innerBody: m[1] ?? "",
      })
    }
  }

  // Sort by start offset ascending, preferring outer (longer) match when nested
  matches.sort((a, b) => a.start - b.start || b.end - a.end)
  const nonOverlapping: typeof matches = []
  let lastEnd = -1
  for (const item of matches) {
    if (item.start >= lastEnd) {
      nonOverlapping.push(item)
      lastEnd = item.end
    }
  }

  // Rebuild stripped text and parse patches strictly in document order
  let working = ""
  let cursor = 0
  for (const item of nonOverlapping) {
    working += rawText.slice(cursor, item.start)
    cursor = item.end
    rawBlocks.push(item.fullMatch)
    const result = parseBlockBody(item.innerBody, options?.currentTree)
    patches.push(...result.ops)
    parseWarnings.push(...result.warnings)
  }
  working += rawText.slice(cursor)

  const legacyStatusBlocks: string[] = []
  const shouldStripLegacy = options?.stripLegacyStatusBlocks ?? true

  for (const legacyPattern of LEGACY_STATUS_BLOCK_PATTERNS) {
    legacyPattern.lastIndex = 0
    if (shouldStripLegacy) {
      working = working.replace(legacyPattern, (match) => {
        legacyStatusBlocks.push(match.trim())
        return ""
      })
    } else {
      let m: RegExpExecArray | null
      while ((m = legacyPattern.exec(working)) !== null) {
        legacyStatusBlocks.push(m[0].trim())
      }
    }
  }

  const strippedText = working.replace(/\n{3,}/g, "\n\n").trim()

  return {
    patches,
    rawBlocks,
    strippedText,
    hasLegacyStatusBlock: legacyStatusBlocks.length > 0,
    legacyStatusBlocks,
    parseWarnings,
  }
}
