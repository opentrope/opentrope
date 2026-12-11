/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Pure value cloning, structural equality, canonical serialization, and content hashing.
 */

import { createHash } from "node:crypto"
import type { JsonArray, JsonObject, JsonValue, VariableTree } from "../types.ts"

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"])

export function isPlainObject(value: unknown): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function assertSafeKey(key: string): void {
  if (FORBIDDEN_KEYS.has(key)) {
    throw new Error(`Disallowed object property key: "${key}"`)
  }
}

export function deepClone<T extends JsonValue>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as T
  }
  const result: JsonObject = {}
  for (const key of Object.keys(value)) {
    assertSafeKey(key)
    result[key] = deepClone((value as JsonObject)[key])
  }
  return result as T
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true
  }
  if (typeof left !== typeof right || left === null || right === null) {
    return false
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false
    }
    for (let i = 0; i < left.length; i++) {
      if (!deepEqual(left[i], right[i])) {
        return false
      }
    }
    return true
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    if (leftKeys.length !== rightKeys.length) {
      return false
    }
    for (const key of leftKeys) {
      if (!Object.prototype.hasOwnProperty.call(right, key)) {
        return false
      }
      if (!deepEqual(left[key], right[key])) {
        return false
      }
    }
    return true
  }
  return false
}

/**
 * Deterministic key-sorted JSON serialization for content-addressed CoW hashing.
 */
export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`
  }
  const sortedKeys = Object.keys(value).sort()
  const entries = sortedKeys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
  return `{${entries.join(",")}}`
}

export function hashVariableTree(tree: VariableTree): string {
  return createHash("sha256").update(canonicalJson(tree)).digest("hex")
}

export function toJsonValue(value: unknown): JsonValue {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return value
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item)) as JsonArray
  }
  if (typeof value === "object") {
    const obj: JsonObject = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue
      assertSafeKey(k)
      obj[k] = toJsonValue(v)
    }
    return obj
  }
  return String(value)
}
