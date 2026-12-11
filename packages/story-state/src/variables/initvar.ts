/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * MVU-compatible [initvar] JSON/YAML parser and lorebook entry initializer.
 */

import type { JsonArray, JsonObject, JsonValue, VariableTree } from "../types.ts"
import { assertSafeKey, isPlainObject, toJsonValue } from "./clone.ts"

export interface ParseInitVarOptions {
  /** Remove keys starting with `$` (such as `$meta`) when true. Defaults to false (lossless). */
  stripMeta?: boolean
}

export interface LorebookInitEntry {
  comment?: string
  name?: string
  keys?: string[]
  key?: string[]
  content: string
  enabled?: boolean
  disable?: boolean
}

/**
 * Strips `//` and `/* ... *\/` comments and trailing commas outside string literals,
 * enabling clean parsing of JSONC-style `[initvar]` blocks.
 */
export function sanitizeRelaxedJson(input: string): string {
  let out = ""
  let inString = false
  let stringQuote = ""
  let i = 0
  const len = input.length

  while (i < len) {
    const ch = input[i]
    const next = i + 1 < len ? input[i + 1] : ""

    if (inString) {
      out += ch
      if (ch === "\\" && i + 1 < len) {
        out += next
        i += 2
        continue
      }
      if (ch === stringQuote) {
        inString = false
      }
      i++
      continue
    }

    if (ch === '"' || ch === "'") {
      inString = true
      stringQuote = ch
      out += ch
      i++
      continue
    }

    // Line comment
    if (ch === "/" && next === "/") {
      i += 2
      while (i < len && input[i] !== "\n") {
        i++
      }
      continue
    }

    // Block comment
    if (ch === "/" && next === "*") {
      i += 2
      while (i < len - 1 && !(input[i] === "*" && input[i + 1] === "/")) {
        i++
      }
      i += 2
      continue
    }

    out += ch
    i++
  }

  // Remove trailing commas before closing } or ] outside strings
  let cleaned = ""
  inString = false
  for (let j = 0; j < out.length; j++) {
    const ch = out[j]
    if (inString) {
      cleaned += ch
      if (ch === "\\" && j + 1 < out.length) {
        cleaned += out[j + 1]
        j++
        continue
      }
      if (ch === stringQuote) {
        inString = false
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      stringQuote = ch
      cleaned += ch
      continue
    }
    if (ch === ",") {
      let k = j + 1
      while (k < out.length && /\s/.test(out[k])) {
        k++
      }
      if (k < out.length && (out[k] === "}" || out[k] === "]")) {
        continue
      }
    }
    cleaned += ch
  }

  return cleaned.trim()
}

function stripInitVarEnvelope(raw: string): string {
  let text = raw.trim()

  // Unwrap <initvar>...</initvar> tags if present
  const tagMatch = text.match(/<initvar[^>]*>([\s\S]*?)<\/initvar>/i)
  if (tagMatch) {
    text = tagMatch[1].trim()
  }

  // Strip leading [initvar] marker line or prefix
  text = text.replace(/^\s*\[initvar\]\s*:?\s*/i, "").trim()

  // Unwrap fenced code block ```json / ```yaml / ```yml / ```jsonc / ```
  const fenceMatch = text.match(/^```(?:jsonc?|ya?ml)?\s*\n([\s\S]*?)\n?```\s*$/i)
  if (fenceMatch) {
    text = fenceMatch[1].trim()
  }

  return text
}

function parseScalarYamlValue(raw: string): JsonValue {
  const trimmed = raw.trim()
  if (trimmed === "" || trimmed === "null" || trimmed === "~") {
    return null
  }
  if (trimmed === "true") return true
  if (trimmed === "false") return false

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    if (trimmed.startsWith('"')) {
      try {
        return JSON.parse(trimmed) as string
      } catch {
        return trimmed.slice(1, -1)
      }
    }
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }

  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
    try {
      return toJsonValue(JSON.parse(sanitizeRelaxedJson(trimmed)))
    } catch {
      // Fall through to inline list parse
      if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
        const inner = trimmed.slice(1, -1).trim()
        if (!inner) return []
        return inner.split(",").map((part) => parseScalarYamlValue(part))
      }
    }
  }

  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (Number.isFinite(num)) {
      return num
    }
  }

  return trimmed
}

function stripInlineYamlComment(line: string): string {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === "\\" && inDouble) {
      i++
      continue
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
      continue
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble
      continue
    }
    if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd()
    }
  }
  return line.trimEnd()
}

interface YamlLine {
  indent: number
  text: string
}

/**
 * Clean-room indentation-driven YAML subset parser (handles nested mappings,
 * sequences, flow collections, block scalars, booleans, numbers, nulls, and CJK keys).
 */
export function parseSimpleYaml(source: string): JsonValue {
  const rawLines = source.replace(/\r\n/g, "\n").split("\n")
  const lines: YamlLine[] = []

  for (const rawLine of rawLines) {
    const cleaned = stripInlineYamlComment(rawLine)
    const trimmed = cleaned.trim()
    if (trimmed === "" || trimmed === "---" || trimmed === "...") {
      continue
    }
    const indent = cleaned.length - cleaned.trimStart().length
    lines.push({ indent, text: trimmed })
  }

  if (lines.length === 0) {
    return {}
  }

  let cursor = 0

  const parseBlock = (minIndent: number): JsonValue => {
    if (cursor >= lines.length) {
      return null
    }
    const first = lines[cursor]
    if (first.text.startsWith("- ") || first.text === "-") {
      return parseSequence(first.indent)
    }
    return parseMapping(minIndent)
  }

  const parseSequence = (seqIndent: number): JsonArray => {
    const arr: JsonArray = []
    while (cursor < lines.length) {
      const line = lines[cursor]
      if (line.indent < seqIndent) break
      if (line.indent > seqIndent) break
      if (!(line.text === "-" || line.text.startsWith("- "))) break

      const rest = line.text === "-" ? "" : line.text.slice(2).trim()
      cursor++

      if (rest === "") {
        if (cursor < lines.length && lines[cursor].indent > seqIndent) {
          arr.push(parseBlock(lines[cursor].indent))
        } else {
          arr.push(null)
        }
        continue
      }

      // Inline mapping item under sequence dash: `- id: f1`
      const colonIdx = findKeyValueColon(rest)
      if (colonIdx !== -1 && !rest.startsWith("{") && !rest.startsWith("[")) {
        const key = unquoteKey(rest.slice(0, colonIdx).trim())
        assertSafeKey(key)
        const valText = rest.slice(colonIdx + 1).trim()
        const obj: JsonObject = {}
        if (valText === "") {
          if (cursor < lines.length && lines[cursor].indent > seqIndent + 2) {
            obj[key] = parseBlock(lines[cursor].indent)
          } else {
            obj[key] = null
          }
        } else {
          obj[key] = parseScalarYamlValue(valText)
        }
        if (cursor < lines.length && lines[cursor].indent > seqIndent) {
          const extra = parseMapping(lines[cursor].indent)
          Object.assign(obj, extra)
        }
        arr.push(obj)
      } else {
        arr.push(parseScalarYamlValue(rest))
      }
    }
    return arr
  }

  const parseMapping = (mapIndent: number): JsonObject => {
    const obj: JsonObject = {}
    while (cursor < lines.length) {
      const line = lines[cursor]
      if (line.indent < mapIndent) break
      if (line.indent > mapIndent) break
      if (line.text.startsWith("- ") || line.text === "-") break

      const colonIdx = findKeyValueColon(line.text)
      if (colonIdx === -1) {
        cursor++
        continue
      }

      const key = unquoteKey(line.text.slice(0, colonIdx).trim())
      assertSafeKey(key)
      const valText = line.text.slice(colonIdx + 1).trim()
      cursor++

      if (valText === "|" || valText === ">") {
        const blockLines: string[] = []
        const blockIndent = cursor < lines.length ? lines[cursor].indent : mapIndent + 2
        while (cursor < lines.length && lines[cursor].indent >= blockIndent) {
          blockLines.push(lines[cursor].text)
          cursor++
        }
        obj[key] = valText === "|" ? blockLines.join("\n") : blockLines.join(" ")
      } else if (valText === "") {
        if (cursor < lines.length && lines[cursor].indent > mapIndent) {
          obj[key] = parseBlock(lines[cursor].indent)
        } else {
          obj[key] = null
        }
      } else {
        obj[key] = parseScalarYamlValue(valText)
      }
    }
    return obj
  }

  return parseBlock(lines[0].indent)
}

function findKeyValueColon(text: string): number {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === "\\" && inDouble) {
      i++
      continue
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
      continue
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble
      continue
    }
    if (ch === ":" && !inSingle && !inDouble) {
      const next = text[i + 1]
      if (next === undefined || /\s/.test(next)) {
        return i
      }
    }
  }
  return -1
}

function unquoteKey(key: string): string {
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    return key.slice(1, -1)
  }
  return key
}

function stripMetaKeysRecursive(value: JsonValue): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => stripMetaKeysRecursive(item))
  }
  if (isPlainObject(value)) {
    const out: JsonObject = {}
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith("$")) continue
      out[k] = stripMetaKeysRecursive(v)
    }
    return out
  }
  return value
}

function tryRuntimeBunYamlParse(source: string): unknown | undefined {
  const bunRuntime = globalThis.Bun as unknown as
    | { YAML?: { parse?: (input: string) => unknown } }
    | undefined
  if (typeof bunRuntime?.YAML?.parse === "function") {
    return bunRuntime.YAML.parse(source)
  }
  return undefined
}

/**
 * Parses an MVU `[initvar]` payload in JSON, relaxed JSON (JSONC), or YAML format
 * into a validated `VariableTree` object.
 */
export function parseInitVar(raw: string, options?: ParseInitVarOptions): VariableTree {
  const body = stripInitVarEnvelope(raw)
  if (!body) {
    return {}
  }

  let parsed: unknown

  // 1. Strict JSON
  try {
    parsed = JSON.parse(body)
  } catch {
    // 2. Relaxed JSON (comments + trailing commas)
    try {
      const sanitized = sanitizeRelaxedJson(body)
      if (sanitized.startsWith("{") || sanitized.startsWith("[")) {
        parsed = JSON.parse(sanitized)
      }
    } catch {
      // Fall through to YAML parsing
    }
  }

  // 3. Native Bun.YAML parser when available
  if (parsed === undefined) {
    try {
      const yamlResult = tryRuntimeBunYamlParse(body)
      if (yamlResult !== undefined) {
        parsed = yamlResult
      }
    } catch {
      // Fall through to clean-room YAML subset parser
    }
  }

  // 4. Clean-room YAML fallback
  if (parsed === undefined) {
    parsed = parseSimpleYaml(body)
  }

  const normalized = toJsonValue(parsed)
  if (!isPlainObject(normalized)) {
    throw new Error("[initvar] payload must evaluate to a key-value object")
  }

  if (options?.stripMeta) {
    return stripMetaKeysRecursive(normalized) as VariableTree
  }
  return normalized
}

function isInitVarEntry(entry: LorebookInitEntry): boolean {
  if (entry.enabled === false || entry.disable === true) {
    // Still allow explicit [initvar] markers that cards keep disabled for scan purposes
    const header = `${entry.comment ?? ""} ${entry.name ?? ""}`.toLowerCase()
    if (header.includes("[initvar]") || entry.content.trimStart().toLowerCase().startsWith("[initvar]")) {
      return true
    }
    return false
  }
  const comment = (entry.comment ?? "").toLowerCase()
  const name = (entry.name ?? "").toLowerCase()
  const keys = [...(entry.keys ?? []), ...(entry.key ?? [])].map((k) => k.toLowerCase())
  if (
    comment.includes("[initvar]") ||
    comment.includes("initvar") ||
    name.includes("[initvar]") ||
    keys.some((k) => k.includes("[initvar]") || k === "initvar")
  ) {
    return true
  }
  return /^\s*(?:\[initvar\]|<initvar\b)/i.test(entry.content)
}

function deepMergeObjects(target: JsonObject, source: JsonObject): JsonObject {
  const result: JsonObject = { ...target }
  for (const [key, value] of Object.entries(source)) {
    assertSafeKey(key)
    const existing = result[key]
    if (isPlainObject(existing) && isPlainObject(value)) {
      result[key] = deepMergeObjects(existing, value)
    } else {
      result[key] = value
    }
  }
  return result
}

/**
 * Scans Lorebook entries for `[initvar]` declarations and merges them into an
 * initial `VariableTree`. Returns `null` if no `[initvar]` entry was found.
 */
export function extractInitVarFromEntries(
  entries: readonly LorebookInitEntry[],
  options?: ParseInitVarOptions,
): VariableTree | null {
  let merged: VariableTree | null = null
  for (const entry of entries) {
    if (!isInitVarEntry(entry)) {
      continue
    }
    const parsed = parseInitVar(entry.content, options)
    merged = merged === null ? parsed : deepMergeObjects(merged, parsed)
  }
  return merged
}
