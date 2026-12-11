/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * RFC 6902 JSON Patch engine with transactional rollback safety and minimal tree diffing.
 */

import {
  JsonPatchError,
  type JsonArray,
  type JsonObject,
  type JsonPatchOperation,
  type JsonValue,
  type VariableTree,
} from "../types.ts"
import { assertSafeKey, deepClone, deepEqual, isPlainObject } from "./clone.ts"
import { encodeJsonPointer, parseJsonPointer } from "./path.ts"

const ARRAY_INDEX_PATTERN = /^(0|[1-9]\d*)$/

function parseArrayIndex(token: string, allowAppend: boolean, length: number): number {
  if (allowAppend && token === "-") {
    return length
  }
  if (!ARRAY_INDEX_PATTERN.test(token)) {
    throw new Error(`Invalid array index token "${token}"`)
  }
  const idx = Number(token)
  const max = allowAppend ? length : length - 1
  if (idx < 0 || idx > max) {
    throw new Error(`Array index ${idx} out of bounds (length=${length})`)
  }
  return idx
}

function getValueAtPointer(root: JsonValue, pointer: string): { exists: boolean; value: JsonValue | undefined } {
  const tokens = parseJsonPointer(pointer)
  let current: JsonValue = root
  for (const token of tokens) {
    assertSafeKey(token)
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX_PATTERN.test(token)) {
        return { exists: false, value: undefined }
      }
      const idx = Number(token)
      if (idx < 0 || idx >= current.length) {
        return { exists: false, value: undefined }
      }
      current = current[idx]
    } else if (isPlainObject(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, token)) {
        return { exists: false, value: undefined }
      }
      current = current[token]
    } else {
      return { exists: false, value: undefined }
    }
  }
  return { exists: true, value: current }
}

function resolveParent(
  root: JsonValue,
  tokens: string[],
): { parent: JsonObject | JsonArray; key: string } {
  let current: JsonValue = root
  for (let i = 0; i < tokens.length - 1; i++) {
    const token = tokens[i]
    assertSafeKey(token)
    if (Array.isArray(current)) {
      const idx = parseArrayIndex(token, false, current.length)
      current = current[idx]
    } else if (isPlainObject(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, token)) {
        throw new Error(`Parent path segment "${token}" does not exist`)
      }
      current = current[token]
    } else {
      throw new Error(`Cannot traverse non-container at segment "${token}"`)
    }
  }

  if (!Array.isArray(current) && !isPlainObject(current)) {
    throw new Error("Target parent is not an object or array")
  }
  const lastKey = tokens[tokens.length - 1]
  assertSafeKey(lastKey)
  return { parent: current, key: lastKey }
}

function isProperPrefix(prefix: string, target: string): boolean {
  if (prefix === "") {
    return target.length > 0
  }
  return target.startsWith(`${prefix}/`)
}

function applySingleOp(root: JsonValue, op: JsonPatchOperation): JsonValue {
  const tokens = parseJsonPointer(op.path)

  switch (op.op) {
    case "add": {
      const clonedVal = deepClone(op.value)
      if (tokens.length === 0) {
        return clonedVal
      }
      const { parent, key } = resolveParent(root, tokens)
      if (Array.isArray(parent)) {
        const idx = parseArrayIndex(key, true, parent.length)
        parent.splice(idx, 0, clonedVal)
      } else {
        parent[key] = clonedVal
      }
      return root
    }

    case "remove": {
      if (tokens.length === 0) {
        throw new Error("Cannot remove the root document")
      }
      const { parent, key } = resolveParent(root, tokens)
      if (Array.isArray(parent)) {
        const idx = parseArrayIndex(key, false, parent.length)
        parent.splice(idx, 1)
      } else {
        if (!Object.prototype.hasOwnProperty.call(parent, key)) {
          throw new Error(`Target key "${key}" does not exist for remove`)
        }
        delete parent[key]
      }
      return root
    }

    case "replace": {
      const clonedVal = deepClone(op.value)
      if (tokens.length === 0) {
        return clonedVal
      }
      const { parent, key } = resolveParent(root, tokens)
      if (Array.isArray(parent)) {
        const idx = parseArrayIndex(key, false, parent.length)
        parent[idx] = clonedVal
      } else {
        if (!Object.prototype.hasOwnProperty.call(parent, key)) {
          throw new Error(`Target key "${key}" does not exist for replace`)
        }
        parent[key] = clonedVal
      }
      return root
    }

    case "move": {
      if (op.from === op.path) {
        // Verify source exists per RFC 6902 section 4.4
        const check = getValueAtPointer(root, op.from)
        if (!check.exists) {
          throw new Error(`Source path "${op.from}" does not exist for move`)
        }
        return root
      }
      if (isProperPrefix(op.from, op.path)) {
        throw new Error(`Cannot move "${op.from}" into its own descendant "${op.path}"`)
      }
      const source = getValueAtPointer(root, op.from)
      if (!source.exists || source.value === undefined) {
        throw new Error(`Source path "${op.from}" does not exist for move`)
      }
      const movedVal = deepClone(source.value)
      const afterRemove = applySingleOp(root, { op: "remove", path: op.from })
      return applySingleOp(afterRemove, { op: "add", path: op.path, value: movedVal })
    }

    case "copy": {
      const source = getValueAtPointer(root, op.from)
      if (!source.exists || source.value === undefined) {
        throw new Error(`Source path "${op.from}" does not exist for copy`)
      }
      return applySingleOp(root, { op: "add", path: op.path, value: deepClone(source.value) })
    }

    case "test": {
      const actual = getValueAtPointer(root, op.path)
      if (!actual.exists) {
        throw new Error(`Test failed: path "${op.path}" does not exist`)
      }
      if (!deepEqual(actual.value, op.value)) {
        throw new Error(
          `Test failed at "${op.path}": expected ${JSON.stringify(op.value)}, got ${JSON.stringify(actual.value)}`,
        )
      }
      return root
    }
  }
}

/**
 * Applies a sequence of RFC 6902 JSON Patch operations atomically.
 * Operates on an isolated deep clone; if any operation fails, throws `JsonPatchError`
 * and leaves the input variable tree completely untouched (full rollback guarantee).
 */
export function applyJsonPatch<T extends VariableTree>(
  document: T,
  operations: readonly JsonPatchOperation[],
): T {
  let working: JsonValue = deepClone(document)

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i]
    try {
      working = applySingleOp(working, op)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new JsonPatchError(i, op, reason)
    }
  }

  if (!isPlainObject(working)) {
    throw new Error("Result of applying JSON Patch to a VariableTree must remain a JSON object")
  }
  return working as T
}

export type TryApplyPatchResult<T extends VariableTree> =
  | { ok: true; document: T }
  | { ok: false; error: JsonPatchError | Error; document: T }

/**
 * Non-throwing wrapper around `applyJsonPatch`. On failure, returns the original
 * unmutated document alongside the structured error.
 */
export function tryApplyJsonPatch<T extends VariableTree>(
  document: T,
  operations: readonly JsonPatchOperation[],
): TryApplyPatchResult<T> {
  try {
    const patched = applyJsonPatch(document, operations)
    return { ok: true, document: patched }
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err))
    return { ok: false, error, document }
  }
}

/**
 * Computes a deterministic sequence of RFC 6902 JSON Patch operations that transforms
 * `base` into `target`. Applying the returned ops to `base` reproduces `target` exactly.
 */
export function diffVariableTrees(
  base: VariableTree,
  target: VariableTree,
): JsonPatchOperation[] {
  const ops: JsonPatchOperation[] = []

  const diffNode = (left: JsonValue, right: JsonValue, segments: (string | number)[]): void => {
    if (deepEqual(left, right)) {
      return
    }

    if (isPlainObject(left) && isPlainObject(right)) {
      const leftKeys = Object.keys(left).sort()
      const rightKeys = Object.keys(right).sort()
      const rightSet = new Set(rightKeys)
      const leftSet = new Set(leftKeys)

      for (const key of leftKeys) {
        if (!rightSet.has(key)) {
          ops.push({ op: "remove", path: encodeJsonPointer([...segments, key]) })
        }
      }

      for (const key of rightKeys) {
        const nextSegs = [...segments, key]
        if (!leftSet.has(key)) {
          ops.push({ op: "add", path: encodeJsonPointer(nextSegs), value: deepClone(right[key]) })
        } else {
          diffNode(left[key], right[key], nextSegs)
        }
      }
      return
    }

    if (Array.isArray(left) && Array.isArray(right)) {
      const common = Math.min(left.length, right.length)
      for (let i = 0; i < common; i++) {
        diffNode(left[i], right[i], [...segments, i])
      }
      if (right.length > left.length) {
        for (let i = left.length; i < right.length; i++) {
          ops.push({
            op: "add",
            path: encodeJsonPointer([...segments, "-"]),
            value: deepClone(right[i]),
          })
        }
      } else if (left.length > right.length) {
        // Remove from end backwards so indices remain valid
        for (let i = left.length - 1; i >= right.length; i--) {
          ops.push({
            op: "remove",
            path: encodeJsonPointer([...segments, i]),
          })
        }
      }
      return
    }

    ops.push({
      op: "replace",
      path: encodeJsonPointer(segments),
      value: deepClone(right),
    })
  }

  diffNode(base, target, [])
  return ops
}
