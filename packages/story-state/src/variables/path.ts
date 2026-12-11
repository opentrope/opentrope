/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Dot-path, bracket-index, and RFC 6901 JSON Pointer navigation for dynamic variable trees.
 */

import type { JsonArray, JsonObject, JsonValue, VariableTree } from "../types.ts"
import { assertSafeKey, deepClone, isPlainObject } from "./clone.ts"

export interface PathSegment {
  key: string
  isIndex: boolean
  index?: number
}

export interface PathLookupOptions {
  /** Disable automatic fallback between `stat_data.*` and root keys. */
  strict?: boolean
  /** Fallback value returned when the resolved path is missing. */
  defaultValue?: unknown
}

/**
 * Escapes a segment per RFC 6901 JSON Pointer specification.
 */
export function escapePointerToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1")
}

/**
 * Unescapes a segment per RFC 6901 JSON Pointer specification.
 */
export function unescapePointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~")
}

/**
 * Decodes an RFC 6901 JSON Pointer (e.g. "/stat_data/角色/能力等级") into raw segment strings.
 */
export function parseJsonPointer(pointer: string): string[] {
  if (pointer === "") {
    return []
  }
  if (!pointer.startsWith("/")) {
    throw new Error(`Invalid JSON Pointer "${pointer}": non-empty pointers must start with "/"`)
  }
  return pointer.slice(1).split("/").map(unescapePointerToken)
}

/**
 * Encodes path segments into an RFC 6901 JSON Pointer string.
 */
export function encodeJsonPointer(segments: readonly (string | number)[]): string {
  if (segments.length === 0) {
    return ""
  }
  return `/${segments.map((seg) => escapePointerToken(String(seg))).join("/")}`
}

/**
 * Parses dot/bracket variable paths such as:
 * - "stat_data.角色.能力等级"
 * - "天气[0]"
 * - "stat_data.角色[\"林清霜\"].装备[1].名称"
 * - "/stat_data/角色/能力等级" (also accepts RFC 6901 pointers directly)
 */
export function parseVariablePath(path: string): PathSegment[] {
  const trimmed = path.trim()
  if (trimmed === "" || trimmed === "$") {
    return []
  }
  if (trimmed.startsWith("/")) {
    return parseJsonPointer(trimmed).map((token) => {
      if (/^(0|[1-9]\d*)$/.test(token)) {
        return { key: token, isIndex: true, index: Number(token) }
      }
      return { key: token, isIndex: false }
    })
  }

  const segments: PathSegment[] = []
  let i = 0
  const len = trimmed.length

  while (i < len) {
    const ch = trimmed[i]
    if (ch === ".") {
      i++
      continue
    }
    if (ch === "[") {
      i++
      if (i >= len) {
        throw new Error(`Unclosed "[" in variable path "${path}"`)
      }
      const quote = trimmed[i]
      if (quote === '"' || quote === "'") {
        i++
        let buf = ""
        let closed = false
        while (i < len) {
          const c = trimmed[i]
          if (c === "\\" && i + 1 < len) {
            buf += trimmed[i + 1]
            i += 2
            continue
          }
          if (c === quote) {
            i++
            closed = true
            break
          }
          buf += c
          i++
        }
        if (!closed || trimmed[i] !== "]") {
          throw new Error(`Malformed quoted bracket segment in variable path "${path}"`)
        }
        i++
        assertSafeKey(buf)
        segments.push({ key: buf, isIndex: false })
      } else {
        const closeIdx = trimmed.indexOf("]", i)
        if (closeIdx === -1) {
          throw new Error(`Unclosed "[" in variable path "${path}"`)
        }
        const inner = trimmed.slice(i, closeIdx).trim()
        i = closeIdx + 1
        if (/^(0|[1-9]\d*)$/.test(inner)) {
          segments.push({ key: inner, isIndex: true, index: Number(inner) })
        } else if (inner.length > 0) {
          assertSafeKey(inner)
          segments.push({ key: inner, isIndex: false })
        } else {
          throw new Error(`Empty bracket segment in variable path "${path}"`)
        }
      }
      continue
    }

    let start = i
    while (i < len && trimmed[i] !== "." && trimmed[i] !== "[") {
      i++
    }
    const token = trimmed.slice(start, i)
    if (token.length > 0) {
      assertSafeKey(token)
      segments.push({ key: token, isIndex: false })
    }
  }

  return segments
}

/**
 * Converts a dot/bracket variable path into an RFC 6901 JSON Pointer.
 */
export function dotPathToJsonPointer(path: string): string {
  const segments = parseVariablePath(path)
  return encodeJsonPointer(segments.map((s) => s.key))
}

/**
 * Formats segments back into a readable dot/bracket path string.
 */
export function formatVariablePath(segments: readonly PathSegment[]): string {
  let out = ""
  for (const seg of segments) {
    if (seg.isIndex) {
      out += `[${seg.index}]`
    } else if (/^[a-zA-Z0-9_\u4e00-\u9fff$-]+$/.test(seg.key)) {
      out += out.length === 0 ? seg.key : `.${seg.key}`
    } else {
      out += `[${JSON.stringify(seg.key)}]`
    }
  }
  return out
}

function resolveSegments(root: JsonValue, segments: PathSegment[]): { found: boolean; value: JsonValue | undefined } {
  let current: JsonValue = root
  for (const seg of segments) {
    if (Array.isArray(current)) {
      const idx = seg.isIndex ? seg.index! : /^(0|[1-9]\d*)$/.test(seg.key) ? Number(seg.key) : -1
      if (idx < 0 || idx >= current.length) {
        return { found: false, value: undefined }
      }
      current = current[idx]
      continue
    }
    if (isPlainObject(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, seg.key)) {
        return { found: false, value: undefined }
      }
      current = current[seg.key]
      continue
    }
    return { found: false, value: undefined }
  }
  return { found: true, value: current }
}

/**
 * Reads a value from a variable tree using dot/bracket path syntax.
 * When `strict` is false (default), gracefully bridges MVU `stat_data.*` prefixes
 * with native top-level variable schemas.
 */
export function getVariableByPath(
  tree: VariableTree,
  path: string,
  options?: PathLookupOptions,
): unknown {
  const segments = parseVariablePath(path)
  if (segments.length === 0) {
    return deepClone(tree)
  }

  const direct = resolveSegments(tree, segments)
  if (direct.found) {
    return direct.value !== undefined ? deepClone(direct.value) : undefined
  }

  if (!options?.strict) {
    // Fallback 1: path starts with `stat_data.` but tree stores keys at top-level
    if (segments[0].key === "stat_data" && segments.length > 1 && !Object.prototype.hasOwnProperty.call(tree, "stat_data")) {
      const unwrapped = resolveSegments(tree, segments.slice(1))
      if (unwrapped.found) {
        return unwrapped.value !== undefined ? deepClone(unwrapped.value) : undefined
      }
    }
    // Fallback 2: tree wraps fields in `stat_data` but caller queried without prefix
    if (segments[0].key !== "stat_data" && isPlainObject(tree.stat_data)) {
      const wrapped = resolveSegments(tree.stat_data, segments)
      if (wrapped.found) {
        return wrapped.value !== undefined ? deepClone(wrapped.value) : undefined
      }
    }
  }

  return options?.defaultValue
}

/**
 * Checks whether a dot/bracket path currently exists in a variable tree.
 */
export function hasVariablePath(tree: VariableTree, path: string, strict = false): boolean {
  const sentinel = Symbol("missing")
  return getVariableByPath(tree, path, { strict, defaultValue: sentinel }) !== sentinel
}

/**
 * Immutably sets a value at the given dot/bracket path, creating intermediate
 * objects or arrays as needed without mutating the input tree.
 */
export function setVariableByPath(
  tree: VariableTree,
  path: string,
  value: JsonValue,
): VariableTree {
  const segments = parseVariablePath(path)
  if (segments.length === 0) {
    if (!isPlainObject(value)) {
      throw new Error("Root variable tree must be a plain JSON object")
    }
    return deepClone(value)
  }

  const cloned = deepClone(tree)
  let current: JsonObject | JsonArray = cloned

  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]
    const nextSeg = segments[i + 1]
    assertSafeKey(seg.key)

    if (Array.isArray(current)) {
      const idx = seg.isIndex ? seg.index! : Number(seg.key)
      if (!Number.isInteger(idx) || idx < 0) {
        throw new Error(`Invalid array index "${seg.key}" in path "${path}"`)
      }
      while (current.length <= idx) {
        current.push(null)
      }
      const existing = current[idx]
      if (nextSeg.isIndex) {
        if (!Array.isArray(existing)) {
          current[idx] = []
        }
        current = current[idx] as JsonArray
      } else {
        if (!isPlainObject(existing)) {
          current[idx] = {}
        }
        current = current[idx] as JsonObject
      }
    } else {
      const existing = current[seg.key]
      if (nextSeg.isIndex) {
        if (!Array.isArray(existing)) {
          current[seg.key] = []
        }
        current = current[seg.key] as JsonArray
      } else {
        if (!isPlainObject(existing)) {
          current[seg.key] = {}
        }
        current = current[seg.key] as JsonObject
      }
    }
  }

  const last = segments[segments.length - 1]
  assertSafeKey(last.key)
  const clonedVal = deepClone(value)

  if (Array.isArray(current)) {
    const idx = last.isIndex ? last.index! : Number(last.key)
    if (!Number.isInteger(idx) || idx < 0) {
      throw new Error(`Invalid array index "${last.key}" in path "${path}"`)
    }
    while (current.length <= idx) {
      current.push(null)
    }
    current[idx] = clonedVal
  } else {
    current[last.key] = clonedVal
  }

  return cloned
}

/**
 * Immutably deletes the value at a dot/bracket path if present.
 */
export function deleteVariableByPath(tree: VariableTree, path: string): VariableTree {
  const segments = parseVariablePath(path)
  if (segments.length === 0) {
    return {}
  }

  const cloned = deepClone(tree)
  let current: JsonValue = cloned

  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]
    if (Array.isArray(current)) {
      const idx = seg.isIndex ? seg.index! : Number(seg.key)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return cloned
      }
      current = current[idx]
    } else if (isPlainObject(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, seg.key)) {
        return cloned
      }
      current = current[seg.key]
    } else {
      return cloned
    }
  }

  const last = segments[segments.length - 1]
  if (Array.isArray(current)) {
    const idx = last.isIndex ? last.index! : Number(last.key)
    if (Number.isInteger(idx) && idx >= 0 && idx < current.length) {
      current.splice(idx, 1)
    }
  } else if (isPlainObject(current)) {
    delete current[last.key]
  }

  return cloned
}

export interface FlattenedVariableEntry {
  dotPath: string
  pointer: string
  value: JsonValue
}

/**
 * Flattens all leaf values (primitives and empty containers) in a variable tree
 * with both readable dot/bracket paths and RFC 6901 JSON Pointers.
 */
export function flattenVariablePaths(
  tree: VariableTree,
  options?: { skipMetaKeys?: boolean },
): FlattenedVariableEntry[] {
  const results: FlattenedVariableEntry[] = []
  const skipMeta = options?.skipMetaKeys ?? false

  const walk = (node: JsonValue, segments: PathSegment[]): void => {
    if (node === null || typeof node !== "object") {
      results.push({
        dotPath: formatVariablePath(segments),
        pointer: encodeJsonPointer(segments.map((s) => s.key)),
        value: node,
      })
      return
    }

    if (Array.isArray(node)) {
      if (node.length === 0) {
        results.push({
          dotPath: formatVariablePath(segments),
          pointer: encodeJsonPointer(segments.map((s) => s.key)),
          value: [],
        })
        return
      }
      for (let i = 0; i < node.length; i++) {
        walk(node[i], [...segments, { key: String(i), isIndex: true, index: i }])
      }
      return
    }

    const keys = Object.keys(node)
    if (keys.length === 0) {
      results.push({
        dotPath: formatVariablePath(segments),
        pointer: encodeJsonPointer(segments.map((s) => s.key)),
        value: {},
      })
      return
    }
    for (const key of keys) {
      if (skipMeta && key.startsWith("$")) {
        continue
      }
      walk(node[key], [...segments, { key, isIndex: false }])
    }
  }

  walk(tree, [])
  return results
}
