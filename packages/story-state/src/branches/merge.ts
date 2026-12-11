/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Three-way variable tree merger with structured path-level conflict detection.
 */

import type {
  JsonObject,
  JsonValue,
  MergeConflict,
  MergeOptions,
  MergeStrategy,
  VariableTree,
} from "../types.ts"
import { deepClone, deepEqual, isPlainObject } from "../variables/clone.ts"
import { encodeJsonPointer } from "../variables/path.ts"

const ABSENT = Symbol("ABSENT")
type MaybeJson = JsonValue | typeof ABSENT

export interface ThreeWayMergeOutput {
  merged: VariableTree
  conflicts: MergeConflict[]
  hasUnresolvedConflicts: boolean
}

function asOptional(val: MaybeJson): JsonValue | undefined {
  return val === ABSENT ? undefined : deepClone(val)
}

/**
 * Performs a deterministic 3-way structural merge of `main` and `branch` relative to their
 * lowest common ancestor `base`. Non-overlapping object edits auto-merge cleanly; overlapping
 * divergent edits are recorded as structured `MergeConflict` entries and resolved per strategy.
 */
export function threeWayMergeTrees(
  base: VariableTree,
  main: VariableTree,
  branch: VariableTree,
  strategy: MergeStrategy = "three-way",
  resolutions?: MergeOptions["conflictResolutions"],
): ThreeWayMergeOutput {
  const conflicts: MergeConflict[] = []

  const resolveConflict = (
    pointer: string,
    baseVal: MaybeJson,
    mainVal: MaybeJson,
    branchVal: MaybeJson,
  ): MaybeJson => {
    const manual = resolutions?.[pointer]
    if (manual === "branch") {
      conflicts.push({
        path: pointer,
        baseValue: asOptional(baseVal),
        mainValue: asOptional(mainVal),
        branchValue: asOptional(branchVal),
        resolution: "branch",
      })
      return branchVal === ABSENT ? ABSENT : deepClone(branchVal)
    }
    if (manual === "main") {
      conflicts.push({
        path: pointer,
        baseValue: asOptional(baseVal),
        mainValue: asOptional(mainVal),
        branchValue: asOptional(branchVal),
        resolution: "main",
      })
      return mainVal === ABSENT ? ABSENT : deepClone(mainVal)
    }
    if (manual && typeof manual === "object" && "custom" in manual) {
      conflicts.push({
        path: pointer,
        baseValue: asOptional(baseVal),
        mainValue: asOptional(mainVal),
        branchValue: asOptional(branchVal),
        resolution: "custom",
      })
      return deepClone(manual.custom)
    }

    if (strategy === "prefer-branch") {
      conflicts.push({
        path: pointer,
        baseValue: asOptional(baseVal),
        mainValue: asOptional(mainVal),
        branchValue: asOptional(branchVal),
        resolution: "branch",
      })
      return branchVal === ABSENT ? ABSENT : deepClone(branchVal)
    }

    if (strategy === "prefer-main") {
      conflicts.push({
        path: pointer,
        baseValue: asOptional(baseVal),
        mainValue: asOptional(mainVal),
        branchValue: asOptional(branchVal),
        resolution: "main",
      })
      return mainVal === ABSENT ? ABSENT : deepClone(mainVal)
    }

    // "three-way" or "abort-on-conflict" without manual override leaves conflict unresolved
    conflicts.push({
      path: pointer,
      baseValue: asOptional(baseVal),
      mainValue: asOptional(mainVal),
      branchValue: asOptional(branchVal),
      resolution: "unresolved",
    })
    return mainVal === ABSENT ? ABSENT : deepClone(mainVal)
  }

  const mergeNode = (
    baseVal: MaybeJson,
    mainVal: MaybeJson,
    branchVal: MaybeJson,
    segments: string[],
  ): MaybeJson => {
    // 1. Branch untouched relative to base -> keep main
    if (
      (baseVal === ABSENT && branchVal === ABSENT) ||
      (baseVal !== ABSENT && branchVal !== ABSENT && deepEqual(baseVal, branchVal))
    ) {
      return mainVal === ABSENT ? ABSENT : deepClone(mainVal)
    }

    // 2. Main untouched relative to base -> accept branch
    if (
      (baseVal === ABSENT && mainVal === ABSENT) ||
      (baseVal !== ABSENT && mainVal !== ABSENT && deepEqual(baseVal, mainVal))
    ) {
      return branchVal === ABSENT ? ABSENT : deepClone(branchVal)
    }

    // 3. Both main and branch converged on identical value -> no conflict
    if (
      (mainVal === ABSENT && branchVal === ABSENT) ||
      (mainVal !== ABSENT && branchVal !== ABSENT && deepEqual(mainVal, branchVal))
    ) {
      return mainVal === ABSENT ? ABSENT : deepClone(mainVal)
    }

    // 4. Recursive key-wise merge when both main and branch are plain objects
    if (
      mainVal !== ABSENT &&
      branchVal !== ABSENT &&
      isPlainObject(mainVal) &&
      isPlainObject(branchVal) &&
      (baseVal === ABSENT || isPlainObject(baseVal))
    ) {
      const baseObj: JsonObject = baseVal === ABSENT ? {} : baseVal
      const allKeys = new Set<string>([
        ...Object.keys(baseObj),
        ...Object.keys(mainVal),
        ...Object.keys(branchVal),
      ])
      const result: JsonObject = {}

      for (const key of [...allKeys].sort()) {
        const bChild: MaybeJson = Object.prototype.hasOwnProperty.call(baseObj, key)
          ? baseObj[key]
          : ABSENT
        const mChild: MaybeJson = Object.prototype.hasOwnProperty.call(mainVal, key)
          ? mainVal[key]
          : ABSENT
        const rChild: MaybeJson = Object.prototype.hasOwnProperty.call(branchVal, key)
          ? branchVal[key]
          : ABSENT

        const mergedChild = mergeNode(bChild, mChild, rChild, [...segments, key])
        if (mergedChild !== ABSENT) {
          result[key] = mergedChild
        }
      }
      return result
    }

    // 5. Divergent modification or delete/modify conflict
    const pointer = encodeJsonPointer(segments)
    return resolveConflict(pointer, baseVal, mainVal, branchVal)
  }

  const mergedRoot = mergeNode(base, main, branch, [])
  const mergedTree: VariableTree =
    mergedRoot !== ABSENT && isPlainObject(mergedRoot) ? mergedRoot : deepClone(main)

  return {
    merged: mergedTree,
    conflicts,
    hasUnresolvedConflicts: conflicts.some((c) => c.resolution === "unresolved"),
  }
}
