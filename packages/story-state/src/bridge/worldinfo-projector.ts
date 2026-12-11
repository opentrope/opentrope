/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Variable-to-WorldInfo Pre-Scan Projector (`should_scan: true`) allowing live variable
 * changes to automatically trigger matching Worldbook / Lorebook entries.
 */

import { estimateTokens, truncateToTokenBudget } from "../summary/tokens.ts"
import type {
  CharacterRelationship,
  CharacterStateRecord,
  ForeshadowingItem,
  NarrativePosition,
  TimelineEvent,
  TimelineNode,
  VariableTree,
  WorldInfoScanProjection,
} from "../types.ts"
import { isPlainObject } from "../variables/clone.ts"
import { flattenVariablePaths } from "../variables/path.ts"

export interface WorldInfoScanOptions {
  /** Include resolved (`已回收`) foreshadowing items in scan text. Defaults to false. */
  includeResolvedForeshadowing?: boolean
  /** Include `$`-prefixed MVU metadata keys. Defaults to false. */
  includeMetaKeys?: boolean
  /** Optional token cap for the projected virtual scan text. */
  maxTokens?: number
  /** Custom source label. Defaults to `"story-state-variables"`. */
  source?: string
}

const KNOWN_NOVEL_ROOT_KEYS = new Set([
  "position",
  "characters",
  "foreshadowing",
  "timeline_events",
  "long_term_constraints",
  "next_chapter_commitments",
  "writing_style",
])

function isTimelineNode(input: TimelineNode | VariableTree): input is TimelineNode {
  return (
    "id" in input &&
    "branchId" in input &&
    "variablesHash" in input &&
    "variables" in input &&
    isPlainObject(input.variables)
  )
}

/**
 * Serializes a narrative state snapshot or variable tree into structured virtual scan text
 * (`shouldScan: true`, `should_scan: true`) so WorldInfo keyword engines automatically
 * activate entries matching current locations, characters, inventory, foreshadowing, and MVU variables.
 */
export function serializeForWorldInfoScan(
  snapshotOrTree: TimelineNode | VariableTree,
  options: WorldInfoScanOptions = {},
): WorldInfoScanProjection {
  const tree: VariableTree = isTimelineNode(snapshotOrTree)
    ? snapshotOrTree.variables
    : snapshotOrTree
  const source = options.source ?? "story-state-variables"
  const includeResolved = options.includeResolvedForeshadowing ?? false
  const includeMeta = options.includeMetaKeys ?? false

  const sections: string[] = []
  const includedPaths: string[] = []

  // 1. Narrative Position
  if (isPlainObject(tree.position)) {
    const pos = tree.position as unknown as Partial<NarrativePosition>
    const bits: string[] = []
    if (pos.volume !== undefined) bits.push(`第${pos.volume}卷`)
    if (pos.chapter !== undefined) bits.push(`第${pos.chapter}章`)
    if (pos.story_time) bits.push(`时间:${pos.story_time}`)
    if (pos.scene) bits.push(`场景:${pos.scene}`)
    if (bits.length > 0) {
      sections.push(`[Position] ${bits.join(" | ")}`)
      includedPaths.push("position")
    }
  }

  // 2. Active Characters
  if (isPlainObject(tree.characters) && Object.keys(tree.characters).length > 0) {
    const charLines: string[] = ["[Characters]"]
    for (const [name, raw] of Object.entries(tree.characters)) {
      if (!isPlainObject(raw)) continue
      const ch = raw as unknown as Partial<CharacterStateRecord>
      const attrs: string[] = []
      if (ch.identity) attrs.push(ch.identity)
      if (ch.location) attrs.push(`位于:${ch.location}`)
      if (ch.state) attrs.push(`状态:${ch.state}`)
      if (ch.goal) attrs.push(`目标:${ch.goal}`)
      if (Array.isArray(ch.resources) && ch.resources.length > 0) {
        attrs.push(`物品:${ch.resources.join(",")}`)
      }
      if (isPlainObject(ch.relationships) && Object.keys(ch.relationships).length > 0) {
        const relTokens = Object.entries(ch.relationships).map(([k, v]) => {
          if (typeof v === "string") return `${k}:${v}`
          if (isPlainObject(v)) {
            const r = v as unknown as Partial<CharacterRelationship>
            return `${r.target || k}:${r.relation ?? ""}`
          }
          return `${k}:${String(v)}`
        })
        attrs.push(`关系:${relTokens.join(",")}`)
      }
      if (Array.isArray(ch.knowledge) && ch.knowledge.length > 0) {
        attrs.push(`情报:${ch.knowledge.join(",")}`)
      }
      charLines.push(`${name}: ${attrs.join(" | ")}`)
      includedPaths.push(`characters.${name}`)
    }
    if (charLines.length > 1) {
      sections.push(charLines.join("\n"))
    }
  }

  // 3. Active Foreshadowing
  if (Array.isArray(tree.foreshadowing) && tree.foreshadowing.length > 0) {
    const items = tree.foreshadowing
      .filter(isPlainObject)
      .map((i) => i as unknown as ForeshadowingItem)
      .filter((f) => includeResolved || f.status !== "已回收")
    if (items.length > 0) {
      const fLines = ["[Foreshadowing]"]
      for (const f of items) {
        fLines.push(`${f.id} [${f.status}]: ${f.summary}`)
        includedPaths.push(`foreshadowing.${f.id}`)
      }
      sections.push(fLines.join("\n"))
    }
  }

  // 4. Timeline Events
  if (Array.isArray(tree.timeline_events) && tree.timeline_events.length > 0) {
    const events = tree.timeline_events
      .filter(isPlainObject)
      .map((i) => i as unknown as TimelineEvent)
    if (events.length > 0) {
      const eLines = ["[Timeline]"]
      for (const ev of events) {
        const chars = ev.involved_characters?.length ? ` (${ev.involved_characters.join(",")})` : ""
        eLines.push(`${ev.id} [${ev.reveal_status}]${chars}: ${ev.objective_fact}`)
        includedPaths.push(`timeline_events.${ev.id}`)
      }
      sections.push(eLines.join("\n"))
    }
  }

  // 5. Constraints & Next Chapter Commitments
  const commitments = Array.isArray(tree.next_chapter_commitments)
    ? tree.next_chapter_commitments.map(String).filter(Boolean)
    : []
  if (commitments.length > 0) {
    sections.push(`[Commitments] ${commitments.join(" ; ")}`)
    includedPaths.push("next_chapter_commitments")
  }

  const constraints = Array.isArray(tree.long_term_constraints)
    ? tree.long_term_constraints.map(String).filter(Boolean)
    : []
  if (constraints.length > 0) {
    sections.push(`[Constraints] ${constraints.join(" ; ")}`)
    includedPaths.push("long_term_constraints")
  }

  // 6. Arbitrary MVU / stat_data & Custom Extension Fields
  const customSubtree: VariableTree = {}
  for (const [k, v] of Object.entries(tree)) {
    if (KNOWN_NOVEL_ROOT_KEYS.has(k)) continue
    if (!includeMeta && k.startsWith("$")) continue
    customSubtree[k] = v
  }

  if (Object.keys(customSubtree).length > 0) {
    const flattened = flattenVariablePaths(customSubtree, { skipMetaKeys: !includeMeta })
    const varLines: string[] = ["[Variables]"]
    for (const entry of flattened) {
      if (entry.value === null || entry.value === "") continue
      if (Array.isArray(entry.value) && entry.value.length === 0) continue
      if (isPlainObject(entry.value) && Object.keys(entry.value).length === 0) continue
      varLines.push(`${entry.dotPath}: ${String(entry.value)}`)
      includedPaths.push(entry.dotPath)
    }
    if (varLines.length > 1) {
      sections.push(varLines.join("\n"))
    }
  }

  let text = sections.join("\n\n").trim()
  if (options.maxTokens !== undefined && options.maxTokens > 0) {
    text = truncateToTokenBudget(text, options.maxTokens)
  }

  return {
    text,
    shouldScan: true,
    should_scan: true,
    source,
    tokenEstimate: estimateTokens(text),
    includedPaths,
  }
}
