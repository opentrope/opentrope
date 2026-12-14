// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Native Terminal Variable Panel view-model supporting Default Web-Novel Schema
// and MVU stat_data trees with RFC 6902 diff highlights, search/filter, and HTML degradation.

import { batch, createMemo, createSignal } from "solid-js"
import { degradeValuePreview } from "./degrader"
import { getVariableRootLabel, tr } from "./i18n"
import type {
  DefaultNovelState,
  JsonPatchOperation,
  StoryLocale,
  VariableDiffStatus,
  VariableSchemaFlavor,
  VariableTree,
  VariableTreeNode,
} from "./types"

const DEFAULT_NOVEL_SECTION_KEYS = new Set([
  "position",
  "characters",
  "foreshadowing",
  "timeline_events",
  "long_term_constraints",
  "next_chapter_commitments",
  "reader_info_gap",
])

export interface VariableDiffEntry {
  readonly status: VariableDiffStatus
  readonly previousValue?: unknown
}

export interface DefaultNovelSummary {
  readonly positionText: string | null
  readonly characterCount: number
  readonly characterPreview: readonly string[]
  readonly foreshadowingCounts: {
    readonly total: number
    readonly planted: number
    readonly progressed: number
    readonly resolved: number
  }
  readonly timelineCount: number
  readonly commitmentCount: number
  readonly commitmentsPreview: readonly string[]
  readonly constraintCount: number
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!isDeepEqual(a[i], b[i])) return false
    }
    return true
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    if (keysA.length !== keysB.length) return false
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false
      if (!isDeepEqual(a[k], b[k])) return false
    }
    return true
  }
  return false
}

export function detectVariableSchemaFlavor(tree: VariableTree): VariableSchemaFlavor {
  const keys = Object.keys(tree)
  const hasNovelKeys = keys.some((k) => DEFAULT_NOVEL_SECTION_KEYS.has(k))
  const hasStatData = Object.prototype.hasOwnProperty.call(tree, "stat_data") && isPlainObject(tree.stat_data)

  if (hasNovelKeys && hasStatData) return "hybrid"
  if (hasNovelKeys) return "default_novel"
  if (hasStatData) return "mvu_stat_data"
  return "generic"
}

export function escapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1")
}

export function dotPathToJsonPointer(dotPath: string): string {
  if (!dotPath) return ""
  const segments: string[] = []
  for (const part of dotPath.split(".")) {
    const arrayMatch = /^([^\[]+)((\[\d+\])+)$/.exec(part)
    if (arrayMatch) {
      segments.push(arrayMatch[1])
      for (const idxMatch of arrayMatch[2].matchAll(/\[(\d+)\]/g)) {
        segments.push(idxMatch[1])
      }
      continue
    }
    if (/^\[\d+\]$/.test(part)) {
      segments.push(part.slice(1, -1))
      continue
    }
    segments.push(part)
  }
  return `/${segments.map(escapeJsonPointerSegment).join("/")}`
}

export function isEditableVariableLeaf(node: VariableTreeNode | undefined): boolean {
  if (!node || node.expandable || node.diffStatus === "removed") return false
  return (
    node.valueKind === "string" ||
    node.valueKind === "number" ||
    node.valueKind === "boolean" ||
    node.valueKind === "null"
  )
}

export function formatInlineEditSeed(node: VariableTreeNode): string {
  if (node.valueKind === "null") return "null"
  if (node.valueKind === "boolean") return node.rawValue ? "true" : "false"
  if (node.valueKind === "number") return String(node.rawValue)
  if (node.valueKind === "string") return typeof node.rawValue === "string" ? node.rawValue : String(node.rawValue ?? "")
  return node.displayValue
}

const JSON_NUMBER_SCALAR_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

/**
 * Parses an inline variable edit string into a typed JSON scalar:
 * - `"true"` / `"false"` -> boolean
 * - `"null"` -> null
 * - valid JSON numeric literal -> number (always when numeric or previously numeric)
 * - everything else -> string
 */
export function parseInlineVariableInput(
  rawInput: string,
  previousKind: VariableTreeNode["valueKind"] = "string",
): unknown {
  const trimmed = rawInput.trim()
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (trimmed === "null") return null
  if (trimmed.length > 0 && JSON_NUMBER_SCALAR_RE.test(trimmed)) {
    const parsed = Number(trimmed)
    if (Number.isFinite(parsed)) return parsed
  }
  if (previousKind === "number" && trimmed.length > 0) {
    const fallbackNum = Number(trimmed)
    if (Number.isFinite(fallbackNum)) return fallbackNum
  }
  return rawInput
}

export function jsonPointerToDotPath(pointer: string): string {
  const trimmed = pointer.replace(/^\/+/, "")
  if (!trimmed) return ""
  const parts = trimmed.split("/").map((seg) => seg.replace(/~1/g, "/").replace(/~0/g, "~"))
  let out = ""
  for (const seg of parts) {
    if (/^\d+$/.test(seg) && out) {
      out += `[${seg}]`
    } else {
      out = out ? `${out}.${seg}` : seg
    }
  }
  return out
}

export function getValueByPath(tree: unknown, path: string): unknown {
  if (!path) return tree
  const segments: string[] = []
  for (const part of path.split(".")) {
    const arrayMatch = /^([^\[]+)((\[\d+\])+)$/.exec(part)
    if (arrayMatch) {
      segments.push(arrayMatch[1])
      for (const idxMatch of arrayMatch[2].matchAll(/\[(\d+)\]/g)) {
        segments.push(idxMatch[1])
      }
    } else if (/^\[\d+\]$/.test(part)) {
      segments.push(part.slice(1, -1))
    } else {
      segments.push(part)
    }
  }

  let current: unknown = tree
  for (const seg of segments) {
    if (Array.isArray(current)) {
      const idx = Number.parseInt(seg, 10)
      if (!Number.isFinite(idx) || idx < 0 || idx >= current.length) return undefined
      current = current[idx]
    } else if (isPlainObject(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, seg)) return undefined
      current = current[seg]
    } else {
      return undefined
    }
  }
  return current
}

/**
 * Computes path-level diffs comparing `previous` to `current` and optionally merging explicit RFC 6902 patches.
 */
export function computeVariableDiffMap(
  previous: VariableTree | undefined,
  current: VariableTree,
  explicitPatches?: readonly JsonPatchOperation[],
): Map<string, VariableDiffEntry> {
  const diffs = new Map<string, VariableDiffEntry>()

  if (previous) {
    const walkDiff = (prevVal: unknown, currVal: unknown, path: string) => {
      if (isDeepEqual(prevVal, currVal)) return

      if (prevVal === undefined && currVal !== undefined) {
        if (path) diffs.set(path, { status: "added" })
        if (isPlainObject(currVal)) {
          for (const [k, v] of Object.entries(currVal)) {
            walkDiff(undefined, v, path ? `${path}.${k}` : k)
          }
        } else if (Array.isArray(currVal)) {
          currVal.forEach((item, idx) => walkDiff(undefined, item, `${path}[${idx}]`))
        }
        return
      }

      if (prevVal !== undefined && currVal === undefined) {
        if (path) diffs.set(path, { status: "removed", previousValue: prevVal })
        return
      }

      if (isPlainObject(prevVal) && isPlainObject(currVal)) {
        if (path) diffs.set(path, { status: "modified", previousValue: prevVal })
        const allKeys = new Set([...Object.keys(prevVal), ...Object.keys(currVal)])
        for (const k of allKeys) {
          walkDiff(prevVal[k], currVal[k], path ? `${path}.${k}` : k)
        }
        return
      }

      if (Array.isArray(prevVal) && Array.isArray(currVal)) {
        if (path) diffs.set(path, { status: "modified", previousValue: prevVal })
        const maxLen = Math.max(prevVal.length, currVal.length)
        for (let i = 0; i < maxLen; i++) {
          walkDiff(prevVal[i], currVal[i], `${path}[${i}]`)
        }
        return
      }

      if (path) {
        diffs.set(path, { status: "modified", previousValue: prevVal })
      }
    }

    walkDiff(previous, current, "")
  }

  if (explicitPatches && explicitPatches.length > 0) {
    for (const op of explicitPatches) {
      const dotPath = op.path.startsWith("/") ? jsonPointerToDotPath(op.path) : op.path
      if (!dotPath) continue
      const prevVal = previous ? getValueByPath(previous, dotPath) : undefined
      if (op.op === "add") {
        diffs.set(dotPath, { status: prevVal === undefined ? "added" : "modified", previousValue: prevVal })
      } else if (op.op === "remove") {
        diffs.set(dotPath, { status: "removed", previousValue: prevVal })
      } else if (op.op === "replace" || op.op === "move" || op.op === "copy") {
        diffs.set(dotPath, { status: "modified", previousValue: prevVal })
      }
    }
  }

  return diffs
}

function classifyForeshadowingStatus(status: unknown): "planted" | "progressed" | "resolved" {
  const s = String(status ?? "").toLowerCase()
  if (s.includes("回收") || s.includes("resolved") || s.includes("paid") || s.includes("closed")) return "resolved"
  if (s.includes("推进") || s.includes("progress") || s.includes("active") || s.includes("hint")) return "progressed"
  return "planted"
}

export function buildDefaultNovelSummary(
  tree: VariableTree,
  locale: StoryLocale = "en",
): DefaultNovelSummary | null {
  const flavor = detectVariableSchemaFlavor(tree)
  if (flavor !== "default_novel" && flavor !== "hybrid") return null
  const novel = tree as DefaultNovelState

  let positionText: string | null = null
  if (isPlainObject(novel.position)) {
    const pos = novel.position
    const chunks = [
      pos.volume !== undefined ? tr(locale, `Vol.${pos.volume}`, `第${pos.volume}卷`) : null,
      pos.chapter !== undefined ? tr(locale, `Ch.${pos.chapter}`, `第${pos.chapter}章`) : null,
      typeof pos.chapter_title === "string" && pos.chapter_title ? pos.chapter_title : null,
      typeof pos.time === "string" && pos.time ? pos.time : null,
      typeof pos.location === "string" && pos.location ? `@${pos.location}` : null,
    ].filter((x): x is string => Boolean(x))
    if (chunks.length > 0) {
      positionText = degradeValuePreview(chunks.join(" · "), 76, locale).preview
    }
  }

  const characterPreview: string[] = []
  let characterCount = 0
  if (Array.isArray(novel.characters)) {
    characterCount = novel.characters.length
    for (const c of novel.characters.slice(0, 4)) {
      if (isPlainObject(c)) {
        const name = String(c.name ?? tr(locale, "Unnamed", "未命名"))
        const status = c.status ? `(${degradeValuePreview(String(c.status), 24, locale).preview})` : ""
        characterPreview.push(`${name}${status}`)
      }
    }
  } else if (isPlainObject(novel.characters)) {
    const entries = Object.entries(novel.characters)
    characterCount = entries.length
    for (const [name, c] of entries.slice(0, 4)) {
      const status = isPlainObject(c) && c.status ? `(${degradeValuePreview(String(c.status), 24, locale).preview})` : ""
      characterPreview.push(`${name}${status}`)
    }
  }

  const foreshadowingList: unknown[] = Array.isArray(novel.foreshadowing)
    ? novel.foreshadowing
    : isPlainObject(novel.foreshadowing)
      ? Object.values(novel.foreshadowing)
      : []

  const foreshadowingCounts = { total: foreshadowingList.length, planted: 0, progressed: 0, resolved: 0 }
  for (const item of foreshadowingList) {
    const bucket = classifyForeshadowingStatus(isPlainObject(item) ? item.status : "planted")
    foreshadowingCounts[bucket] += 1
  }

  const timelineCount = Array.isArray(novel.timeline_events) ? novel.timeline_events.length : 0

  const rawCommitments = Array.isArray(novel.next_chapter_commitments)
    ? novel.next_chapter_commitments
    : isPlainObject(novel.next_chapter_commitments)
      ? Object.values(novel.next_chapter_commitments)
      : []
  const commitmentsPreview = rawCommitments
    .slice(0, 3)
    .map((item) => degradeValuePreview(typeof item === "string" ? item : JSON.stringify(item), 64).preview)

  const constraintCount = Array.isArray(novel.long_term_constraints)
    ? novel.long_term_constraints.length
    : isPlainObject(novel.long_term_constraints)
      ? Object.keys(novel.long_term_constraints).length
      : 0

  return {
    positionText,
    characterCount,
    characterPreview,
    foreshadowingCounts,
    timelineCount,
    commitmentCount: rawCommitments.length,
    commitmentsPreview,
    constraintCount,
  }
}

function formatTerminalValue(
  value: unknown,
  maxLen = 72,
  locale: StoryLocale = "en",
): {
  readonly kind: VariableTreeNode["valueKind"]
  readonly display: string
  readonly degradedBlocksCount: number
  readonly childCount: number
} {
  if (value === null) {
    return { kind: "null", display: "null", degradedBlocksCount: 0, childCount: 0 }
  }
  if (value === undefined) {
    return { kind: "undefined", display: "undefined", degradedBlocksCount: 0, childCount: 0 }
  }
  if (typeof value === "string") {
    const degraded = degradeValuePreview(value, maxLen, locale)
    return {
      kind: "string",
      display: degraded.preview,
      degradedBlocksCount: degraded.foldedCount,
      childCount: 0,
    }
  }
  if (typeof value === "number") {
    return { kind: "number", display: String(value), degradedBlocksCount: 0, childCount: 0 }
  }
  if (typeof value === "boolean") {
    return { kind: "boolean", display: value ? "true" : "false", degradedBlocksCount: 0, childCount: 0 }
  }
  if (Array.isArray(value)) {
    return {
      kind: "array",
      display: tr(locale, `[${value.length} items]`, `[${value.length} 项]`),
      degradedBlocksCount: 0,
      childCount: value.length,
    }
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).filter((k) => k !== "$meta" && k !== "__meta")
    const summaryKeys = keys.slice(0, 3).join(", ")
    const suffix = keys.length > 3 ? ", …" : ""
    return {
      kind: "object",
      display: `{${keys.length} ${tr(locale, "keys", "键")}${summaryKeys ? `: ${summaryKeys}${suffix}` : ""}}`,
      degradedBlocksCount: 0,
      childCount: keys.length,
    }
  }
  return { kind: "string", display: String(value), degradedBlocksCount: 0, childCount: 0 }
}

function resolveSectionTag(rootKey: string): VariableTreeNode["section"] {
  switch (rootKey) {
    case "position":
    case "characters":
    case "foreshadowing":
    case "timeline_events":
    case "long_term_constraints":
    case "next_chapter_commitments":
    case "reader_info_gap":
    case "stat_data":
      return rootKey
    default:
      return "custom"
  }
}

export interface FlattenVariableTreeOptions {
  readonly previousTree?: VariableTree
  readonly explicitPatches?: readonly JsonPatchOperation[]
  readonly expandedPaths?: ReadonlySet<string>
  readonly searchQuery?: string
  readonly onlyChanged?: boolean
  readonly maxValueLength?: number
  readonly locale?: StoryLocale
}

interface InternalNode {
  readonly node: VariableTreeNode
  readonly children: InternalNode[]
  matchesFilter: boolean
  hasMatchingDescendant: boolean
}

export function flattenVariableTree(
  tree: VariableTree,
  options?: FlattenVariableTreeOptions,
): {
  readonly nodes: readonly VariableTreeNode[]
  readonly diffCounts: { readonly added: number; readonly modified: number; readonly removed: number }
  readonly totalLeafCount: number
} {
  const locale: StoryLocale = options?.locale ?? "en"
  const diffMap = computeVariableDiffMap(options?.previousTree, tree, options?.explicitPatches)
  const expanded = options?.expandedPaths ?? new Set<string>()
  const query = (options?.searchQuery ?? "").trim().toLowerCase()
  const onlyChanged = options?.onlyChanged ?? false
  const maxValueLength = options?.maxValueLength ?? 68

  const diffCounts = { added: 0, modified: 0, removed: 0 }
  let totalLeafCount = 0

  const buildBranch = (
    key: string,
    path: string,
    jsonPointer: string,
    value: unknown,
    depth: number,
    rootSection: VariableTreeNode["section"],
    forcedRemoved?: { previousValue: unknown },
  ): InternalNode => {
    const diffEntry = forcedRemoved
      ? { status: "removed" as const, previousValue: forcedRemoved.previousValue }
      : diffMap.get(path)
    const diffStatus: VariableDiffStatus = diffEntry?.status ?? "unchanged"
    const formatted = forcedRemoved
      ? formatTerminalValue(forcedRemoved.previousValue, maxValueLength, locale)
      : formatTerminalValue(value, maxValueLength, locale)

    const previousDisplayValue =
      diffEntry?.previousValue !== undefined && !isPlainObject(diffEntry.previousValue) && !Array.isArray(diffEntry.previousValue)
        ? formatTerminalValue(diffEntry.previousValue, 40, locale).display
        : undefined

    const label = (depth === 0 ? getVariableRootLabel(key, locale) : undefined) ?? key
    let badge: string | undefined
    if (rootSection === "foreshadowing" && isPlainObject(value) && typeof value.status === "string") {
      badge = value.status
    } else if (formatted.degradedBlocksCount > 0) {
      badge = tr(locale, `Folded×${formatted.degradedBlocksCount}`, `折叠HTML×${formatted.degradedBlocksCount}`)
    }

    const children: InternalNode[] = []
    if (!forcedRemoved && isPlainObject(value)) {
      const currKeys = Object.keys(value).filter((k) => k !== "$meta" && k !== "__meta")
      const prevObj = options?.previousTree ? getValueByPath(options.previousTree, path) : undefined
      const removedKeys = isPlainObject(prevObj)
        ? Object.keys(prevObj).filter((k) => k !== "$meta" && k !== "__meta" && !Object.prototype.hasOwnProperty.call(value, k))
        : []

      for (const childKey of currKeys) {
        const childPath = path ? `${path}.${childKey}` : childKey
        const childPointer = `${jsonPointer}/${escapeJsonPointerSegment(childKey)}`
        children.push(buildBranch(childKey, childPath, childPointer, value[childKey], depth + 1, rootSection))
      }
      for (const removedKey of removedKeys) {
        const childPath = path ? `${path}.${removedKey}` : removedKey
        const childPointer = `${jsonPointer}/${escapeJsonPointerSegment(removedKey)}`
        children.push(
          buildBranch(removedKey, childPath, childPointer, undefined, depth + 1, rootSection, {
            previousValue: (prevObj as Record<string, unknown>)[removedKey],
          }),
        )
      }
    } else if (!forcedRemoved && Array.isArray(value)) {
      value.forEach((item, idx) => {
        const childPath = `${path}[${idx}]`
        const childPointer = `${jsonPointer}/${idx}`
        const itemLabel =
          isPlainObject(item) && (typeof item.title === "string" || typeof item.name === "string" || typeof item.event === "string")
            ? `[${idx}] ${String(item.title ?? item.name ?? item.event)}`
            : `[${idx}]`
        children.push(buildBranch(itemLabel, childPath, childPointer, item, depth + 1, rootSection))
      })
    }

    if (children.length === 0) {
      totalLeafCount += 1
      if (diffStatus === "added") diffCounts.added += 1
      else if (diffStatus === "modified") diffCounts.modified += 1
      else if (diffStatus === "removed") diffCounts.removed += 1
    }

    const hasDescendantDiff = children.some((c) => c.node.diffStatus !== "unchanged" || c.node.hasDescendantDiff)
    const expandable = children.length > 0
    const isExpanded = expandable && (expanded.has(path) || (query.length > 0 && children.some((c) => c.matchesFilter || c.hasMatchingDescendant)))

    const haystack = `${path} ${label} ${formatted.display} ${badge ?? ""}`.toLowerCase()
    const matchesSearch = !query || haystack.includes(query)
    const matchesDiff = !onlyChanged || diffStatus !== "unchanged"
    const matchesFilter = matchesSearch && matchesDiff
    const hasMatchingDescendant = children.some((c) => c.matchesFilter || c.hasMatchingDescendant)

    const node: VariableTreeNode = {
      id: path,
      path,
      jsonPointer,
      key,
      label,
      depth,
      valueKind: formatted.kind,
      rawValue: forcedRemoved ? forcedRemoved.previousValue : value,
      displayValue: formatted.display,
      previousDisplayValue,
      diffStatus,
      hasDescendantDiff,
      childCount: children.length,
      expandable,
      expanded: isExpanded || (onlyChanged && hasMatchingDescendant),
      degradedBlocksCount: formatted.degradedBlocksCount,
      badge,
      section: rootSection,
    }

    return {
      node,
      children,
      matchesFilter,
      hasMatchingDescendant,
    }
  }

  const rootOrder = [
    "position",
    "characters",
    "foreshadowing",
    "timeline_events",
    "next_chapter_commitments",
    "long_term_constraints",
    "reader_info_gap",
    "stat_data",
  ]
  const presentKeys = Object.keys(tree).filter((k) => k !== "$meta" && k !== "__meta")
  const removedRootKeys = options?.previousTree
    ? Object.keys(options.previousTree).filter(
        (k) => k !== "$meta" && k !== "__meta" && !Object.prototype.hasOwnProperty.call(tree, k),
      )
    : []

  const orderedPresent = [
    ...rootOrder.filter((k) => presentKeys.includes(k)),
    ...presentKeys.filter((k) => !rootOrder.includes(k)).sort(),
  ]

  const roots: InternalNode[] = []
  for (const k of orderedPresent) {
    roots.push(buildBranch(k, k, `/${escapeJsonPointerSegment(k)}`, tree[k], 0, resolveSectionTag(k)))
  }
  for (const k of removedRootKeys) {
    roots.push(
      buildBranch(k, k, `/${escapeJsonPointerSegment(k)}`, undefined, 0, resolveSectionTag(k), {
        previousValue: options?.previousTree?.[k],
      }),
    )
  }

  const flattened: VariableTreeNode[] = []
  const emit = (item: InternalNode) => {
    const keep =
      query || onlyChanged ? item.matchesFilter || item.hasMatchingDescendant : true
    if (!keep) return
    flattened.push(item.node)
    if (item.node.expandable && item.node.expanded) {
      for (const child of item.children) {
        emit(child)
      }
    }
  }

  for (const root of roots) emit(root)

  return {
    nodes: flattened,
    diffCounts,
    totalLeafCount,
  }
}

export type VariablePatchHandler = (
  patch: readonly JsonPatchOperation[],
  summaryNote?: string,
) => void | Promise<unknown>

export type VariableUndoHandler = () => void | Promise<unknown>

export interface VariablePanelControllerOptions {
  readonly initialTree?: VariableTree
  readonly previousTree?: VariableTree
  readonly explicitPatches?: readonly JsonPatchOperation[]
  readonly initialViewMode?: "tree" | "table"
  readonly initialExpandedPaths?: readonly string[]
  readonly initialLocale?: StoryLocale
  readonly onPatchVariables?: VariablePatchHandler
  readonly onUndoVariables?: VariableUndoHandler
}

export interface VariableEditCommitResult {
  readonly node: VariableTreeNode
  readonly value: unknown
  readonly patch: readonly JsonPatchOperation[]
}

export interface VariablePanelController {
  readonly locale: () => StoryLocale
  readonly tree: () => VariableTree
  readonly previousTree: () => VariableTree | undefined
  readonly flavor: () => VariableSchemaFlavor
  readonly summary: () => DefaultNovelSummary | null
  readonly nodes: () => readonly VariableTreeNode[]
  readonly diffCounts: () => { readonly added: number; readonly modified: number; readonly removed: number }
  readonly totalLeafCount: () => number
  readonly searchQuery: () => string
  readonly onlyChanged: () => boolean
  readonly viewMode: () => "tree" | "table"
  readonly selectedIndex: () => number
  readonly selectedNode: () => VariableTreeNode | undefined
  readonly editingPath: () => string | null
  readonly editingNode: () => VariableTreeNode | undefined
  readonly editingDraft: () => string
  readonly busyAction: () => string | null
  readonly actionError: () => string | null
  readonly canPatchVariables: () => boolean
  readonly canUndoVariables: () => boolean
  readonly setLocale: (locale: StoryLocale) => void
  readonly setSnapshot: (nextTree: VariableTree, opts?: { previousTree?: VariableTree; patches?: readonly JsonPatchOperation[] }) => void
  readonly setPatchHandlers: (handlers: {
    readonly onPatchVariables?: VariablePatchHandler
    readonly onUndoVariables?: VariableUndoHandler
  }) => void
  readonly setActionState: (state: { readonly busy?: string | null; readonly error?: string | null }) => void
  readonly setSearchQuery: (query: string) => void
  readonly toggleOnlyChanged: () => void
  readonly setViewMode: (mode: "tree" | "table") => void
  readonly toggleViewMode: () => void
  readonly toggleExpand: (path: string) => void
  readonly expandAll: () => void
  readonly collapseAll: () => void
  readonly moveSelection: (delta: number) => void
  readonly selectIndex: (index: number) => void
  readonly toggleSelected: () => void
  readonly startEditingNode: (node: VariableTreeNode) => boolean
  readonly startEditingSelected: () => VariableTreeNode | null
  readonly setEditingDraft: (value: string) => void
  readonly cancelEditing: () => void
  readonly commitEditing: (opts?: {
    readonly draft?: string
    readonly summaryNote?: string
    readonly onPatchVariables?: VariablePatchHandler
  }) => VariableEditCommitResult | null
  readonly patchVariables: (patch: readonly JsonPatchOperation[], summaryNote?: string) => void
  readonly undoVariables: (overrideHandler?: VariableUndoHandler) => boolean
}

function collectExpandablePaths(value: unknown, prefix = "", acc: Set<string> = new Set()): Set<string> {
  if (isPlainObject(value)) {
    if (prefix) acc.add(prefix)
    for (const [k, v] of Object.entries(value)) {
      if (k === "$meta" || k === "__meta") continue
      collectExpandablePaths(v, prefix ? `${prefix}.${k}` : k, acc)
    }
  } else if (Array.isArray(value)) {
    if (prefix) acc.add(prefix)
    value.forEach((item, idx) => collectExpandablePaths(item, `${prefix}[${idx}]`, acc))
  }
  return acc
}

export function createVariablePanelController(options?: VariablePanelControllerOptions): VariablePanelController {
  const initialTree = options?.initialTree ?? {}
  const defaultExpanded = new Set<string>(
    options?.initialExpandedPaths ?? Object.keys(initialTree).filter((k) => k !== "$meta" && k !== "__meta"),
  )

  const [locale, setLocale] = createSignal<StoryLocale>(options?.initialLocale ?? "en")
  const [tree, setTree] = createSignal<VariableTree>(initialTree)
  const [previousTree, setPreviousTree] = createSignal<VariableTree | undefined>(options?.previousTree)
  const [explicitPatches, setExplicitPatches] = createSignal<readonly JsonPatchOperation[] | undefined>(
    options?.explicitPatches,
  )
  const [expandedPaths, setExpandedPaths] = createSignal<ReadonlySet<string>>(defaultExpanded)
  const [searchQuery, setSearchQuerySignal] = createSignal("")
  const [onlyChanged, setOnlyChanged] = createSignal(false)
  const [viewMode, setViewMode] = createSignal<"tree" | "table">(options?.initialViewMode ?? "tree")
  const [selectedIndex, setSelectedIndex] = createSignal(0)
  const [editingPath, setEditingPath] = createSignal<string | null>(null)
  const [editingDraft, setEditingDraft] = createSignal("")
  const [busyAction, setBusyAction] = createSignal<string | null>(null)
  const [actionError, setActionError] = createSignal<string | null>(null)
  const [hasPatchHandler, setHasPatchHandler] = createSignal(Boolean(options?.onPatchVariables))
  const [hasUndoHandler, setHasUndoHandler] = createSignal(Boolean(options?.onUndoVariables))

  let patchHandler: VariablePatchHandler | undefined = options?.onPatchVariables
  let undoHandler: VariableUndoHandler | undefined = options?.onUndoVariables

  const flavor = createMemo(() => detectVariableSchemaFlavor(tree()))
  const summary = createMemo(() => buildDefaultNovelSummary(tree(), locale()))
  const flattened = createMemo(() =>
    flattenVariableTree(tree(), {
      previousTree: previousTree(),
      explicitPatches: explicitPatches(),
      expandedPaths: expandedPaths(),
      searchQuery: searchQuery(),
      onlyChanged: onlyChanged(),
      locale: locale(),
    }),
  )

  const nodes = createMemo(() => flattened().nodes)
  const diffCounts = createMemo(() => flattened().diffCounts)
  const totalLeafCount = createMemo(() => flattened().totalLeafCount)
  const selectedNode = createMemo(() => {
    const list = nodes()
    if (list.length === 0) return undefined
    const clamped = Math.max(0, Math.min(selectedIndex(), list.length - 1))
    return list[clamped]
  })
  const editingNode = createMemo(() => {
    const targetPath = editingPath()
    if (!targetPath) return undefined
    return nodes().find((n) => n.path === targetPath)
  })

  const setPatchHandlers = (handlers: {
    readonly onPatchVariables?: VariablePatchHandler
    readonly onUndoVariables?: VariableUndoHandler
  }) => {
    if ("onPatchVariables" in handlers) {
      patchHandler = handlers.onPatchVariables
      setHasPatchHandler(Boolean(handlers.onPatchVariables))
    }
    if ("onUndoVariables" in handlers) {
      undoHandler = handlers.onUndoVariables
      setHasUndoHandler(Boolean(handlers.onUndoVariables))
    }
  }

  const setActionState = (state: { readonly busy?: string | null; readonly error?: string | null }) => {
    batch(() => {
      if ("busy" in state) setBusyAction(state.busy ?? null)
      if ("error" in state) setActionError(state.error ?? null)
    })
  }

  const setSnapshot = (
    nextTree: VariableTree,
    opts?: { previousTree?: VariableTree; patches?: readonly JsonPatchOperation[] },
  ) => {
    const prev = opts && "previousTree" in opts ? opts.previousTree : tree()
    setPreviousTree(prev)
    setTree(nextTree)
    setExplicitPatches(opts?.patches)
    setExpandedPaths((curr) => {
      const next = new Set(curr)
      for (const rootKey of Object.keys(nextTree)) {
        if (rootKey !== "$meta" && rootKey !== "__meta") next.add(rootKey)
      }
      return next
    })
  }

  const setSearchQuery = (query: string) => {
    setSearchQuerySignal(query)
    setSelectedIndex(0)
  }

  const toggleOnlyChanged = () => {
    setOnlyChanged((v) => !v)
    setSelectedIndex(0)
  }

  const toggleViewMode = () => {
    setViewMode((v) => (v === "tree" ? "table" : "tree"))
  }

  const toggleExpand = (path: string) => {
    setExpandedPaths((curr) => {
      const next = new Set(curr)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const expandAll = () => {
    setExpandedPaths(collectExpandablePaths(tree()))
  }

  const collapseAll = () => {
    setExpandedPaths(new Set<string>())
    setSelectedIndex(0)
  }

  const moveSelection = (delta: number) => {
    const count = nodes().length
    if (count === 0) {
      setSelectedIndex(0)
      return
    }
    setSelectedIndex((curr) => Math.max(0, Math.min(count - 1, curr + delta)))
  }

  const selectIndex = (index: number) => {
    const count = nodes().length
    if (count === 0) {
      setSelectedIndex(0)
      return
    }
    setSelectedIndex(Math.max(0, Math.min(count - 1, index)))
  }

  const toggleSelected = () => {
    const node = selectedNode()
    if (node?.expandable) toggleExpand(node.path)
  }

  const startEditingNode = (node: VariableTreeNode): boolean => {
    if (!isEditableVariableLeaf(node)) return false
    const idx = nodes().findIndex((n) => n.path === node.path)
    batch(() => {
      if (idx >= 0) setSelectedIndex(idx)
      setEditingPath(node.path)
      setEditingDraft(formatInlineEditSeed(node))
      setActionError(null)
    })
    return true
  }

  const startEditingSelected = (): VariableTreeNode | null => {
    const node = selectedNode()
    if (!node || !isEditableVariableLeaf(node)) return null
    startEditingNode(node)
    return node
  }

  const cancelEditing = () => {
    batch(() => {
      setEditingPath(null)
      setEditingDraft("")
    })
  }

  const patchVariables = (patch: readonly JsonPatchOperation[], summaryNote?: string) => {
    void patchHandler?.(patch, summaryNote)
  }

  const commitEditing = (opts?: {
    readonly draft?: string
    readonly summaryNote?: string
    readonly onPatchVariables?: VariablePatchHandler
  }): VariableEditCommitResult | null => {
    const node = editingNode()
    if (!node) {
      cancelEditing()
      return null
    }
    const rawDraft = opts?.draft !== undefined ? opts.draft : editingDraft()
    const parsedValue = parseInlineVariableInput(rawDraft, node.valueKind)
    const patch: readonly JsonPatchOperation[] = [{ op: "replace", path: node.jsonPointer, value: parsedValue }]
    const summaryNote = opts?.summaryNote ?? "Manual edit"
    cancelEditing()
    const handler = opts?.onPatchVariables ?? patchHandler
    void handler?.(patch, summaryNote)
    return { node, value: parsedValue, patch }
  }

  const undoVariables = (overrideHandler?: VariableUndoHandler): boolean => {
    const handler = overrideHandler ?? undoHandler
    if (!handler) return false
    cancelEditing()
    void handler()
    return true
  }

  return {
    locale,
    tree,
    previousTree,
    flavor,
    summary,
    nodes,
    diffCounts,
    totalLeafCount,
    searchQuery,
    onlyChanged,
    viewMode,
    selectedIndex,
    selectedNode,
    editingPath,
    editingNode,
    editingDraft,
    busyAction,
    actionError,
    canPatchVariables: hasPatchHandler,
    canUndoVariables: hasUndoHandler,
    setLocale,
    setSnapshot,
    setPatchHandlers,
    setActionState,
    setSearchQuery,
    toggleOnlyChanged,
    setViewMode,
    toggleViewMode,
    toggleExpand,
    expandAll,
    collapseAll,
    moveSelection,
    selectIndex,
    toggleSelected,
    startEditingNode,
    startEditingSelected,
    setEditingDraft,
    cancelEditing,
    commitEditing,
    patchVariables,
    undoVariables,
  }
}
