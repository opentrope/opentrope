/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Core domain types, Zod validation schemas, and shared error definitions.
 */

import { z } from "zod"

// ---------------------------------------------------------------------------
// JSON & Dynamic Variable Tree Types
// ---------------------------------------------------------------------------

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonObject | JsonArray
export type JsonObject = { [key: string]: JsonValue }
export type JsonArray = JsonValue[]

export type VariableTree = JsonObject

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
)

// ---------------------------------------------------------------------------
// RFC 6902 JSON Patch Types
// ---------------------------------------------------------------------------

export type JsonPatchOpName = "add" | "remove" | "replace" | "move" | "copy" | "test"

export interface JsonPatchAddOp {
  op: "add"
  path: string
  value: JsonValue
}

export interface JsonPatchRemoveOp {
  op: "remove"
  path: string
}

export interface JsonPatchReplaceOp {
  op: "replace"
  path: string
  value: JsonValue
}

export interface JsonPatchMoveOp {
  op: "move"
  from: string
  path: string
}

export interface JsonPatchCopyOp {
  op: "copy"
  from: string
  path: string
}

export interface JsonPatchTestOp {
  op: "test"
  path: string
  value: JsonValue
}

export type JsonPatchOperation =
  | JsonPatchAddOp
  | JsonPatchRemoveOp
  | JsonPatchReplaceOp
  | JsonPatchMoveOp
  | JsonPatchCopyOp
  | JsonPatchTestOp

export const jsonPatchOperationSchema: z.ZodType<JsonPatchOperation> = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), path: z.string(), value: jsonValueSchema }),
  z.object({ op: z.literal("remove"), path: z.string() }),
  z.object({ op: z.literal("replace"), path: z.string(), value: jsonValueSchema }),
  z.object({ op: z.literal("move"), from: z.string(), path: z.string() }),
  z.object({ op: z.literal("copy"), from: z.string(), path: z.string() }),
  z.object({ op: z.literal("test"), path: z.string(), value: jsonValueSchema }),
])

export class JsonPatchError extends Error {
  public readonly opIndex: number
  public readonly operation: JsonPatchOperation
  public readonly reason: string

  constructor(opIndex: number, operation: JsonPatchOperation, reason: string) {
    super(`JSON Patch failed at op[${opIndex}] (${operation.op} ${operation.path}): ${reason}`)
    this.name = "JsonPatchError"
    this.opIndex = opIndex
    this.operation = operation
    this.reason = reason
  }
}

// ---------------------------------------------------------------------------
// Default Web-Novel Variable Schema Types
// ---------------------------------------------------------------------------

export const FORESHADOWING_STATUSES = ["已埋", "推进", "已回收"] as const
export type ForeshadowingStatus = (typeof FORESHADOWING_STATUSES)[number]

export const REVEAL_STATUSES = ["未揭示", "部分揭示", "已揭示"] as const
export type RevealStatus = (typeof REVEAL_STATUSES)[number]

export interface NarrativePosition {
  volume: number
  chapter: number
  story_time: string
  scene: string
  [key: string]: JsonValue
}

export interface CharacterRelationship {
  target: string
  relation: string
  affinity?: number
  tension?: string
  notes?: string
  [key: string]: JsonValue | undefined
}

export interface CharacterStateRecord {
  identity: string
  location: string
  goal: string
  state: string
  resources: string[]
  relationships: Record<string, string | CharacterRelationship>
  knowledge: string[]
  [key: string]: JsonValue | Record<string, string | CharacterRelationship> | undefined
}

export interface ForeshadowingItem {
  id: string
  summary: string
  status: ForeshadowingStatus
  planted_chapter: number
  planned_chapter: number | null
  resolved_chapter?: number | null
  notes?: string
  [key: string]: JsonValue | undefined
}

export interface TimelineEvent {
  id: string
  objective_fact: string
  reader_knowledge: string
  reveal_status: RevealStatus
  chapter?: number
  story_time?: string
  involved_characters?: string[]
  [key: string]: JsonValue | undefined
}

export interface DefaultNovelState {
  position: NarrativePosition
  characters: Record<string, CharacterStateRecord>
  foreshadowing: ForeshadowingItem[]
  timeline_events: TimelineEvent[]
  long_term_constraints: string[]
  next_chapter_commitments: string[]
  writing_style?: string
  [key: string]:
    | JsonValue
    | NarrativePosition
    | Record<string, CharacterStateRecord>
    | ForeshadowingItem[]
    | TimelineEvent[]
    | undefined
}

export const narrativePositionSchema = z.object({
  volume: z.number().int().min(1),
  chapter: z.number().int().min(0),
  story_time: z.string(),
  scene: z.string(),
})

export const characterRelationshipSchema = z.object({
  target: z.string(),
  relation: z.string(),
  affinity: z.number().optional(),
  tension: z.string().optional(),
  notes: z.string().optional(),
})

export const characterStateSchema = z.object({
  identity: z.string(),
  location: z.string(),
  goal: z.string(),
  state: z.string(),
  resources: z.array(z.string()),
  relationships: z.record(z.string(), z.union([z.string(), characterRelationshipSchema])),
  knowledge: z.array(z.string()),
})

export const foreshadowingItemSchema = z.object({
  id: z.string().min(1),
  summary: z.string().min(1),
  status: z.enum(FORESHADOWING_STATUSES),
  planted_chapter: z.number().int().min(0),
  planned_chapter: z.number().int().min(0).nullable(),
  resolved_chapter: z.number().int().min(0).nullable().optional(),
  notes: z.string().optional(),
})

export const timelineEventSchema = z.object({
  id: z.string().min(1),
  objective_fact: z.string().min(1),
  reader_knowledge: z.string(),
  reveal_status: z.enum(REVEAL_STATUSES),
  chapter: z.number().int().min(0).optional(),
  story_time: z.string().optional(),
  involved_characters: z.array(z.string()).optional(),
})

export const defaultNovelStateSchema = z.object({
  position: narrativePositionSchema,
  characters: z.record(z.string(), characterStateSchema),
  foreshadowing: z.array(foreshadowingItemSchema),
  timeline_events: z.array(timelineEventSchema),
  long_term_constraints: z.array(z.string()),
  next_chapter_commitments: z.array(z.string()),
  writing_style: z.string().optional(),
})

// ---------------------------------------------------------------------------
// Copy-on-Write Snapshot DAG & Branch Types
// ---------------------------------------------------------------------------

export type NodeKind = "init" | "chapter" | "floor" | "merge" | "checkpoint"
export type MessageRole = "user" | "assistant" | "system" | "narrator"
export type BranchMode = "write" | "tavern"
export type BranchStatus = "active" | "merged" | "archived"

export interface SwipeEntry {
  id: string
  content: string
  rawOutput?: string
  createdAt: string
  updatedAt?: string
  patchApplied?: JsonPatchOperation[]
  variablesHash?: string
  metadata?: JsonObject
}

export interface TimelineNode {
  id: string
  branchId: string
  parentId: string | null
  kind: NodeKind
  sequence: number
  chapterNumber: number | null
  volumeNumber: number | null
  title: string | null
  role: MessageRole | null
  swipes: SwipeEntry[]
  activeSwipeIndex: number
  variablesHash: string
  variables: VariableTree
  patchFromParent: JsonPatchOperation[]
  createdAt: string
  updatedAt: string
  metadata: JsonObject
}

export interface BranchRecord {
  id: string
  name: string
  headSnapshotId: string
  forkedFromSnapshotId: string | null
  forkedFromBranchId: string | null
  mode: BranchMode
  status: BranchStatus
  metadata: JsonObject
  createdAt: string
  updatedAt: string
}

export type MergeStrategy = "three-way" | "abort-on-conflict" | "prefer-branch" | "prefer-main"

export interface MergeConflict {
  path: string
  baseValue: JsonValue | undefined
  mainValue: JsonValue | undefined
  branchValue: JsonValue | undefined
  resolution: "branch" | "main" | "custom" | "unresolved"
}

export interface MergeOptions {
  conflictResolutions?: Record<string, "main" | "branch" | { custom: JsonValue }>
  markBranchMerged?: boolean
  commitTitle?: string
  metadata?: JsonObject
}

export interface MergeResult {
  merged: boolean
  strategy: MergeStrategy
  baseSnapshotId: string
  mainHeadBeforeId: string
  branchHeadId: string
  newMainSnapshotId?: string
  appliedPatches: JsonPatchOperation[]
  conflicts: MergeConflict[]
  mergedVariables?: VariableTree
}

export interface ExtractedFloorMessage {
  floor: number
  nodeId: string
  role: MessageRole
  content: string
  title: string | null
  createdAt: string
}

export interface ExtractedFloorRange {
  branchId: string
  branchName: string
  fromFloor: number
  toFloor: number
  nodes: TimelineNode[]
  messages: ExtractedFloorMessage[]
  combinedText: string
  startVariables: VariableTree
  endVariables: VariableTree
  variableDiff: JsonPatchOperation[]
  suggestedOutlineSeed: string
}

// ---------------------------------------------------------------------------
// Adaptive Dual-Track Settlement Types
// ---------------------------------------------------------------------------

export type SettlementMode = "write" | "tavern"
export type SettlementTrack = "inline" | "logistics" | "logistics-pending" | "noop"

export interface InlinePatchExtractionResult {
  patches: JsonPatchOperation[]
  rawBlocks: string[]
  strippedText: string
  hasLegacyStatusBlock: boolean
  legacyStatusBlocks: string[]
  parseWarnings: string[]
}

export interface LogisticsSettlementPrompt {
  systemPrompt: string
  userPrompt: string
  mode: SettlementMode
  chapterNumber?: number
  volumeNumber?: number
  sceneTitle?: string
  legacyStatusBlocks: string[]
}

export interface LogisticsSummaryPayload {
  text: string
  title?: string
  keyFacts?: string[]
}

export interface LogisticsSettlementPayload {
  patches: JsonPatchOperation[]
  summary?: LogisticsSummaryPayload
  nextCommitments?: string[]
  notes?: string
}

export type LogisticsModelExecutor = (
  prompt: LogisticsSettlementPrompt,
) => Promise<string> | string

// ---------------------------------------------------------------------------
// Hierarchical Plot Summary Types
// ---------------------------------------------------------------------------

export type SummaryLevel = "floor_micro" | "chapter" | "volume"

export interface PlotSummaryRecord {
  id: string
  branchId: string
  level: SummaryLevel
  volumeNumber: number | null
  chapterNumber: number | null
  fromChapter: number | null
  toChapter: number | null
  fromFloor: number | null
  toFloor: number | null
  title: string
  content: string
  keyFacts: string[]
  tokenEstimate: number
  sourceSnapshotIds: string[]
  createdAt: string
  updatedAt: string
}

export interface RecalledSummaryContext {
  items: PlotSummaryRecord[]
  formattedText: string
  totalTokens: number
  maxTokens: number
  budgetUsedRatio: number
  truncatedCount: number
  breakdown: {
    volumeCount: number
    chapterCount: number
    microCount: number
  }
}

// ---------------------------------------------------------------------------
// Bridge Types (xbgetvar & WorldInfo Pre-Scan)
// ---------------------------------------------------------------------------

export interface VariableAccessor {
  getVar(path: string, defaultVal?: unknown): unknown
  setVar?(path: string, val: unknown): void
  getMessageVar?(path: string, defaultVal?: unknown): unknown
  getXbVar?(key: string): string | undefined
}

export type XbSemanticCategory =
  | "summary"
  | "writing_style"
  | "character_patch"
  | "relationship_progress"
  | "status_patch"
  | "plot_suggestion"

export type XbResolutionSource = "override" | "variable" | "semantic-link" | "miss"

export interface XbVarResolutionDetail {
  rawInput: string
  namespace: string | null
  field: string
  fullKey: string
  source: XbResolutionSource
  semanticCategory?: XbSemanticCategory
  value: string | undefined
}

export interface WorldInfoScanProjection {
  text: string
  shouldScan: true
  should_scan: true
  source: string
  tokenEstimate: number
  includedPaths: string[]
}
