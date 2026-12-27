import type {
  BranchDagNodeDto,
  BranchDagNodeKindDto,
  BranchesStateResponse,
  ChapterSnapshotDto,
  FloorMessageDto,
  OverlayProfileMode,
  StoryBranchDto,
  VariableDiffEntryDto,
} from "@opencode/client/opentrope"
import { Option, Schema } from "effect"

export type DagViewMode = "write" | "tavern" | "auto"

export type ResolvedDagMode = "write" | "tavern"

export type DagBranchFilter = "all" | "active"

export type DagEdgeKind = "straight" | "fork" | "merge"

export interface BuildBranchDagOptions {
  readonly viewMode?: DagViewMode
  readonly activeStoryMode?: OverlayProfileMode
  readonly branchFilter?: DagBranchFilter
}

export interface DagLayoutNode {
  readonly nodeId: string
  readonly snapshotId: string
  readonly parentNodeId: string | null
  readonly branchId: string
  readonly branchName: string
  readonly isMainBranch: boolean
  readonly isActiveBranch: boolean
  readonly isBranchHead: boolean
  readonly isActiveHead: boolean
  readonly isForkOrigin: boolean
  readonly isMergeTarget: boolean
  readonly isInheritedAncestor: boolean
  readonly kind: BranchDagNodeKindDto
  readonly lane: number
  readonly row: number
  readonly topoOrder: number
  readonly floorIndex: number
  readonly chapterNumber?: number
  readonly title: string
  readonly role?: FloorMessageDto["role"]
  readonly speaker?: string
  readonly charCount?: number
  readonly swipes: readonly string[]
  readonly activeSwipeIndex: number
  readonly excerpt: string
  readonly timestamp?: number
  readonly variableCount?: number
  readonly variablePatchCount: number
  readonly variableDiffs: readonly VariableDiffEntryDto[]
  readonly variableDiffsTruncated: boolean
  readonly totalVariableDiffCount: number
  readonly summaryNote?: string
}

export interface DagLayoutEdge {
  readonly id: string
  readonly fromNodeId: string
  readonly toNodeId: string
  readonly fromLane: number
  readonly toLane: number
  readonly fromRow: number
  readonly toRow: number
  readonly fromOrder: number
  readonly toOrder: number
  readonly kind: DagEdgeKind
  readonly branchId: string
}

export interface DagLaneInfo {
  readonly lane: number
  readonly branchId: string
  readonly branchName: string
  readonly isMain: boolean
  readonly isActive: boolean
  readonly status: StoryBranchDto["status"]
  readonly mode: StoryBranchDto["mode"]
  readonly headSnapshotId?: string
  readonly nodeCount: number
}

export interface BranchDagLayout {
  readonly resolvedMode: ResolvedDagMode
  readonly hasWriteNodes: boolean
  readonly hasTavernNodes: boolean
  readonly usedFallback: boolean
  readonly activeBranchId: string
  readonly lanes: readonly DagLaneInfo[]
  readonly nodes: readonly DagLayoutNode[]
  readonly edges: readonly DagLayoutEdge[]
  readonly laneCount: number
  readonly rowCount: number
}

export interface FormattedVariableDiff {
  readonly op: VariableDiffEntryDto["op"]
  readonly symbol: "+" | "~" | "-"
  readonly path: string
  readonly beforeText?: string
  readonly afterText?: string
  readonly summary: string
}

export interface FormattedVariableDiffList {
  readonly entries: readonly FormattedVariableDiff[]
  readonly shownCount: number
  readonly totalCount: number
  readonly omittedCount: number
  readonly truncated: boolean
}

export interface DagCanvasNodeRect {
  readonly nodeId: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface DagCanvasEdgePath {
  readonly id: string
  readonly path: string
  readonly kind: DagEdgeKind
  readonly branchId: string
  readonly laneTone: number
  readonly endX: number
  readonly endY: number
}

export interface DagCanvasGeometry {
  readonly width: number
  readonly height: number
  readonly columnWidth: number
  readonly columnGap: number
  readonly paddingX: number
  readonly paddingY: number
  readonly nodeRects: Readonly<Record<string, DagCanvasNodeRect>>
  readonly edgePaths: readonly DagCanvasEdgePath[]
}

export interface DagRailGeometry {
  readonly railWidth: number
  readonly height: number
  readonly rowHeight: number
  readonly rowGap: number
  readonly paddingTop: number
  readonly nodeCenters: Readonly<Record<string, { readonly x: number; readonly y: number }>>
  readonly edgePaths: readonly DagCanvasEdgePath[]
}

const LANE_TONE_COUNT = 5

const EXCERPT_MAX_CHARS = 120

const isStringValue = Schema.is(Schema.String)

const isNumberValue = Schema.is(Schema.Number)

const isBooleanValue = Schema.is(Schema.Boolean)

const decodeJsonValue = Schema.decodeUnknownOption(Schema.Json)

export function laneToneIndex(lane: number): number {
  return ((lane % LANE_TONE_COUNT) + LANE_TONE_COUNT) % LANE_TONE_COUNT
}

export function buildCompactExcerpt(raw: string | undefined, maxLength = EXCERPT_MAX_CHARS): string {
  if (!raw) return ""
  const singleLine = raw.replace(/\s+/g, " ").trim()

  if (singleLine.length <= maxLength) return singleLine

  return `${singleLine.slice(0, Math.max(1, maxLength - 1))}…`
}

export function formatDiffValue(value: Schema.Json | undefined, maxLength = 64): string {
  if (value === undefined) return "undefined"

  if (value === null) return "null"

  if (isStringValue(value)) {
    const compact = value.replace(/\s+/g, " ").trim()

    if (compact.length === 0) return '""'

    if (compact.length <= maxLength) return compact

    return `${compact.slice(0, Math.max(1, maxLength - 1))}…`
  }

  if (isNumberValue(value) || isBooleanValue(value)) return String(value)

  const serialized = JSON.stringify(value)

  if (serialized === undefined) return String(value)

  if (serialized.length <= maxLength) return serialized

  return `${serialized.slice(0, Math.max(1, maxLength - 1))}…`
}

function formatEntryBoundValue(entry: VariableDiffEntryDto, side: "before" | "after", maxLength: number): string {
  const raw = side === "before" ? entry.before : entry.after

  if (raw === undefined) return "undefined"

  const decoded = Option.getOrUndefined(decodeJsonValue(raw))

  if (decoded !== undefined) return formatDiffValue(decoded, maxLength)

  return formatDiffValue(String(raw), maxLength)
}

export function formatVariableDiffEntry(
  entry: VariableDiffEntryDto,
  maxValueLength = 64,
): FormattedVariableDiff {
  if (entry.op === "add") {
    const afterText = formatEntryBoundValue(entry, "after", maxValueLength)

    return {
      op: "add",
      symbol: "+",
      path: entry.path,
      afterText,
      summary: `+ ${entry.path}: ${afterText}`,
    }
  }

  if (entry.op === "remove") {
    const beforeText = formatEntryBoundValue(entry, "before", maxValueLength)

    return {
      op: "remove",
      symbol: "-",
      path: entry.path,
      beforeText,
      summary: `- ${entry.path}: ${beforeText}`,
    }
  }

  const beforeText = formatEntryBoundValue(entry, "before", maxValueLength)
  const afterText = formatEntryBoundValue(entry, "after", maxValueLength)

  return {
    op: "replace",
    symbol: "~",
    path: entry.path,
    beforeText,
    afterText,
    summary: `~ ${entry.path}: ${beforeText} → ${afterText}`,
  }
}

export function formatVariableDiffList(
  diffs: readonly VariableDiffEntryDto[],
  options?: {
    readonly truncated?: boolean
    readonly totalCount?: number
    readonly maxValueLength?: number
  },
): FormattedVariableDiffList {
  const maxValueLength = options?.maxValueLength ?? 64
  const entries = diffs.map((item) => formatVariableDiffEntry(item, maxValueLength))
  const shownCount = entries.length
  const totalCount = Math.max(shownCount, options?.totalCount ?? shownCount)
  const truncated = options?.truncated === true || totalCount > shownCount
  const omittedCount = Math.max(0, totalCount - shownCount)

  return {
    entries,
    shownCount,
    totalCount,
    omittedCount,
    truncated,
  }
}

export function formatDagTimestamp(timestamp?: number): string {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return ""

  const date = new Date(timestamp)

  if (Number.isNaN(date.getTime())) return ""

  const pad = (value: number) => String(value).padStart(2, "0")

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function synthesizeFallbackDagNodes(response: BranchesStateResponse): readonly BranchDagNodeDto[] {
  const branchesById = new Map<string, StoryBranchDto>()

  for (const branch of response.branches) {
    branchesById.set(branch.id, branch)
  }

  const seenIds = new Set<string>()
  const synthesized: BranchDagNodeDto[] = []
  const lastByBranch = new Map<string, string>()

  const sortedChapters = [...response.chapterSnapshots].sort((a, b) => {
    if (a.branchId === b.branchId) return a.chapterNumber - b.chapterNumber
    const aMain = branchesById.get(a.branchId)?.isMain || a.branchId === "main"
    const bMain = branchesById.get(b.branchId)?.isMain || b.branchId === "main"

    if (aMain !== bMain) return aMain ? -1 : 1

    return a.chapterNumber - b.chapterNumber
  })

  for (const chapter of sortedChapters) {
    const nodeId = chapter.snapshotId

    if (seenIds.has(nodeId)) continue
    seenIds.add(nodeId)

    const inferredParent =
      chapter.parentSnapshotId !== undefined
        ? chapter.parentSnapshotId
        : (lastByBranch.get(chapter.branchId) ?? branchesById.get(chapter.branchId)?.parentSnapshotId ?? null)

    lastByBranch.set(chapter.branchId, nodeId)
    synthesized.push(chapterToDagNode(chapter, inferredParent))
  }

  const sortedFloors = [...response.floors].sort((a, b) => a.floorIndex - b.floorIndex)

  for (const floor of sortedFloors) {
    const snapshotId = floor.snapshotId ?? floor.nodeId

    if (seenIds.has(floor.nodeId) || seenIds.has(snapshotId)) continue
    seenIds.add(floor.nodeId)
    seenIds.add(snapshotId)

    const branchId = floor.branchId ?? response.activeBranchId

    const inferredParent =
      floor.parentNodeId !== undefined
        ? floor.parentNodeId
        : (lastByBranch.get(branchId) ?? branchesById.get(branchId)?.parentSnapshotId ?? null)

    lastByBranch.set(branchId, floor.nodeId)
    synthesized.push(floorToDagNode(floor, branchId, snapshotId, inferredParent))
  }

  return synthesized
}

function chapterToDagNode(chapter: ChapterSnapshotDto, parentId: string | null): BranchDagNodeDto {
  const diffs = chapter.variableDiffs ?? []

  return {
    nodeId: chapter.snapshotId,
    snapshotId: chapter.snapshotId,
    parentNodeId: parentId,
    parentSnapshotId: parentId,
    branchId: chapter.branchId,
    kind: "chapter",
    floorIndex: chapter.chapterNumber,
    title: chapter.title || `第${chapter.chapterNumber}章`,
    chapterNumber: chapter.chapterNumber,
    charCount: chapter.charCount,
    timestamp: chapter.timestamp,
    variableCount: chapter.variableCount,
    variablePatchCount: chapter.totalVariableDiffCount ?? diffs.length,
    variableDiffs: diffs,
    variableDiffsTruncated: chapter.variableDiffsTruncated,
    totalVariableDiffCount: chapter.totalVariableDiffCount,
  }
}

function floorToDagNode(
  floor: FloorMessageDto,
  branchId: string,
  snapshotId: string,
  parentId: string | null,
): BranchDagNodeDto {
  const diffs = floor.variableDiffs ?? []

  return {
    nodeId: floor.nodeId,
    snapshotId,
    parentNodeId: parentId,
    parentSnapshotId: parentId,
    branchId,
    kind: "floor",
    floorIndex: floor.floorIndex,
    role: floor.role,
    speaker: floor.speaker,
    swipes: floor.swipes,
    activeSwipeIndex: floor.activeSwipeIndex,
    timestamp: floor.timestamp,
    variablePatchCount: floor.variablePatchCount ?? floor.totalVariableDiffCount ?? diffs.length,
    variableDiffs: diffs,
    variableDiffsTruncated: floor.variableDiffsTruncated,
    totalVariableDiffCount: floor.totalVariableDiffCount,
    summaryNote: floor.summaryNote,
  }
}

function resolveMode(
  requested: DagViewMode,
  activeStoryMode: OverlayProfileMode | undefined,
  activeBranch: StoryBranchDto | undefined,
  hasWriteNodes: boolean,
  hasTavernNodes: boolean,
): ResolvedDagMode {
  if (requested === "write") return "write"

  if (requested === "tavern") return "tavern"

  if (activeStoryMode === "tavern") {
    if (hasTavernNodes || !hasWriteNodes) return "tavern"

    return "write"
  }

  if (activeStoryMode === "write" || activeStoryMode === "plan" || activeStoryMode === "build") {
    if (hasWriteNodes || !hasTavernNodes) return "write"

    return "tavern"
  }

  if (activeBranch?.mode === "tavern") {
    if (hasTavernNodes || !hasWriteNodes) return "tavern"

    return "write"
  }

  if (hasWriteNodes) return "write"

  if (hasTavernNodes) return "tavern"

  return activeBranch?.mode ?? "write"
}

function isPrimaryNodeForMode(node: BranchDagNodeDto, mode: ResolvedDagMode): boolean {
  return mode === "write" ? node.kind === "chapter" : node.kind === "floor"
}

function extractMergedBranchHint(node: BranchDagNodeDto): string | undefined {
  if (node.title) {
    const titleMatch = node.title.match(/^Merge\s+(.+?)\s*(?:->|→)\s*main/i)

    if (titleMatch?.[1]) return titleMatch[1].trim()
  }

  const firstSwipe = node.swipes?.[0]

  if (firstSwipe) {
    const swipeMatch = firstSwipe.match(/branch\s+"([^"]+)"/i)

    if (swipeMatch?.[1]) return swipeMatch[1].trim()
  }

  return undefined
}

function resolveNearestKeptAncestor(
  startParentId: string | null,
  rawById: ReadonlyMap<string, BranchDagNodeDto>,
  keptIds: ReadonlySet<string>,
): string | null {
  const visited = new Set<string>()
  let cursor = startParentId

  while (cursor) {
    if (keptIds.has(cursor)) return cursor

    if (visited.has(cursor)) return null
    visited.add(cursor)
    cursor = rawById.get(cursor)?.parentNodeId ?? null
  }

  return null
}

function isMainBranchRecord(branch: StoryBranchDto | undefined, branchId: string): boolean {
  return branch?.isMain === true || branchId === "main"
}

function defaultDagNodeTitle(raw: BranchDagNodeDto): string {
  const explicit = raw.title?.trim()

  if (explicit) return explicit

  switch (raw.kind) {
    case "chapter":
      return `第${raw.chapterNumber ?? raw.floorIndex}章`
    case "init":
      return "Root"
    case "merge":
      return "Merge → main"
    default:
      return raw.speaker?.trim() || `F${raw.floorIndex}`
  }
}

export function buildBranchDagLayout(
  response: BranchesStateResponse | undefined,
  options?: BuildBranchDagOptions,
): BranchDagLayout {
  const activeBranchId = response?.activeBranchId ?? "main"

  if (!response) {
    const fallbackMode: ResolvedDagMode = options?.viewMode === "tavern" || options?.activeStoryMode === "tavern"
      ? "tavern"
      : "write"

    return {
      resolvedMode: fallbackMode,
      hasWriteNodes: false,
      hasTavernNodes: false,
      usedFallback: false,
      activeBranchId,
      lanes: [],
      nodes: [],
      edges: [],
      laneCount: 0,
      rowCount: 0,
    }
  }

  const hasExplicitDag = (response.dagNodes?.length ?? 0) > 0
  const usedFallback = !hasExplicitDag
  const rawNodes = hasExplicitDag ? (response.dagNodes ?? []) : synthesizeFallbackDagNodes(response)

  const branchesById = new Map<string, StoryBranchDto>()

  for (const branch of response.branches) {
    branchesById.set(branch.id, branch)
  }

  const rawById = new Map<string, BranchDagNodeDto>()
  const rawOrder = new Map<string, number>()

  for (const [idx, node] of rawNodes.entries()) {
    rawById.set(node.nodeId, node)
    rawOrder.set(node.nodeId, idx)
  }

  const hasWriteNodes = rawNodes.some((node) => node.kind === "chapter")
  const hasTavernNodes = rawNodes.some((node) => node.kind === "floor")

  const resolvedMode = resolveMode(
    options?.viewMode ?? "auto",
    options?.activeStoryMode,
    branchesById.get(activeBranchId),
    hasWriteNodes,
    hasTavernNodes,
  )

  const branchFilter: DagBranchFilter = options?.branchFilter ?? "all"

  // Restrict to active branch lineage when "active" filter is selected.
  const lineageIds = new Set<string>()

  if (branchFilter === "active") {
    const walkUp = (startId: string | undefined | null) => {
      let cursor = startId ?? null

      while (cursor && !lineageIds.has(cursor)) {
        lineageIds.add(cursor)
        cursor = rawById.get(cursor)?.parentNodeId ?? null
      }
    }

    walkUp(branchesById.get(activeBranchId)?.headSnapshotId)

    for (const node of rawNodes) {
      if (node.branchId === activeBranchId) walkUp(node.nodeId)
    }
  }

  const eligibleNodes =
    branchFilter === "active" ? rawNodes.filter((node) => lineageIds.has(node.nodeId)) : rawNodes

  // Select primary nodes for the resolved mode plus structural merge/init anchors.
  const primaryIds = new Set<string>()

  for (const node of eligibleNodes) {
    if (isPrimaryNodeForMode(node, resolvedMode)) primaryIds.add(node.nodeId)
  }

  const primaryAndMergeIds = new Set<string>(primaryIds)

  if (primaryIds.size > 0) {
    for (const node of eligibleNodes) {
      if (node.kind === "merge") primaryAndMergeIds.add(node.nodeId)
    }
  }

  // Keep `init` nodes only when they serve as a root/fork anchor for included nodes.
  const keptIds = new Set<string>(primaryAndMergeIds)

  if (primaryAndMergeIds.size > 0) {
    const anchorSearchIds = new Set<string>(primaryAndMergeIds)

    for (const node of eligibleNodes) {
      if (node.kind === "init") anchorSearchIds.add(node.nodeId)
    }

    const childrenByInit = new Map<string, BranchDagNodeDto[]>()

    for (const node of eligibleNodes) {
      if (!primaryAndMergeIds.has(node.nodeId)) continue
      const ancestor = resolveNearestKeptAncestor(node.parentNodeId, rawById, anchorSearchIds)

      if (!ancestor) continue
      const ancestorNode = rawById.get(ancestor)

      if (ancestorNode?.kind !== "init") continue
      const bucket = childrenByInit.get(ancestor) ?? []

      bucket.push(node)
      childrenByInit.set(ancestor, bucket)
    }

    for (const [initId, children] of childrenByInit.entries()) {
      const initNode = rawById.get(initId)

      if (!initNode) continue
      const distinctBranches = new Set(children.map((child) => child.branchId))

      const hasForkAtInit =
        children.length >= 2 ||
        distinctBranches.size > 1 ||
        children.some((child) => child.branchId !== initNode.branchId)

      if (hasForkAtInit) keptIds.add(initId)
    }
  }

  const keptRawNodes = eligibleNodes.filter((node) => keptIds.has(node.nodeId))

  if (keptRawNodes.length === 0) {
    return {
      resolvedMode,
      hasWriteNodes,
      hasTavernNodes,
      usedFallback,
      activeBranchId,
      lanes: [],
      nodes: [],
      edges: [],
      laneCount: 0,
      rowCount: 0,
    }
  }

  // Resolve effective parent for every kept node (bridging across filtered-out intermediate nodes).
  const effectiveParentById = new Map<string, string | null>()

  for (const node of keptRawNodes) {
    effectiveParentById.set(node.nodeId, resolveNearestKeptAncestor(node.parentNodeId, rawById, keptIds))
  }

  // Assign deterministic branch lane indices: main is always 0, forks are 1, 2, ...
  const presentBranchIds = new Set<string>(keptRawNodes.map((node) => node.branchId))
  const orderedBranchIds: string[] = []

  const mainBranchFromList = response.branches.find((branch) => branch.isMain)?.id

  const mainBranchId =
    mainBranchFromList && presentBranchIds.has(mainBranchFromList)
      ? mainBranchFromList
      : presentBranchIds.has("main")
        ? "main"
        : undefined

  if (mainBranchId) orderedBranchIds.push(mainBranchId)

  for (const branch of response.branches) {
    if (branch.id === mainBranchId) continue

    if (presentBranchIds.has(branch.id) && !orderedBranchIds.includes(branch.id)) {
      orderedBranchIds.push(branch.id)
    }
  }

  for (const node of keptRawNodes) {
    if (!orderedBranchIds.includes(node.branchId)) orderedBranchIds.push(node.branchId)
  }

  const laneByBranchId = new Map<string, number>()

  for (const [idx, branchId] of orderedBranchIds.entries()) {
    laneByBranchId.set(branchId, idx)
  }

  // Resolve branch head nodes in the kept set.
  const headNodeIdByBranch = new Map<string, string>()

  for (const branchId of orderedBranchIds) {
    const branchRecord = branchesById.get(branchId)
    const declaredHead = branchRecord?.headSnapshotId

    const resolvedFromDeclared =
      declaredHead && keptIds.has(declaredHead)
        ? declaredHead
        : declaredHead
          ? resolveNearestKeptAncestor(declaredHead, rawById, keptIds)
          : null

    if (resolvedFromDeclared && rawById.get(resolvedFromDeclared)?.branchId === branchId) {
      headNodeIdByBranch.set(branchId, resolvedFromDeclared)
      continue
    }

    const branchNodes = keptRawNodes.filter((node) => node.branchId === branchId)
    const lastBranchNode = branchNodes[branchNodes.length - 1]

    if (lastBranchNode) headNodeIdByBranch.set(branchId, lastBranchNode.nodeId)
  }

  const activeBranchRecord = branchesById.get(activeBranchId)

  const activeHeadNodeId =
    (activeBranchRecord?.headSnapshotId && keptIds.has(activeBranchRecord.headSnapshotId)
      ? activeBranchRecord.headSnapshotId
      : activeBranchRecord?.headSnapshotId
        ? resolveNearestKeptAncestor(activeBranchRecord.headSnapshotId, rawById, keptIds)
        : null) ??
    headNodeIdByBranch.get(activeBranchId) ??
    null

  // Identify incoming merge links from merged branches to `kind === "merge"` nodes.
  const mergeSourcesByTarget = new Map<string, { readonly fromNodeId: string; readonly branchId: string }>()
  const usedMergedBranches = new Set<string>()

  for (const node of keptRawNodes) {
    if (node.kind !== "merge") continue
    const hint = extractMergedBranchHint(node)
    const nonMainBranches = orderedBranchIds.filter((id) => id !== node.branchId)

    const matchedBranchId =
      nonMainBranches.find((id) => {
        if (!hint) return false
        const record = branchesById.get(id)

        return record?.name === hint || id === hint
      }) ??
      nonMainBranches.find((id) => {
        const record = branchesById.get(id)

        return record?.status === "merged" && !usedMergedBranches.has(id)
      })

    if (!matchedBranchId) continue
    const sourceHeadId = headNodeIdByBranch.get(matchedBranchId)

    if (!sourceHeadId || sourceHeadId === node.nodeId || sourceHeadId === effectiveParentById.get(node.nodeId)) {
      continue
    }

    usedMergedBranches.add(matchedBranchId)
    mergeSourcesByTarget.set(node.nodeId, { fromNodeId: sourceHeadId, branchId: matchedBranchId })
  }

  // Build adjacency for cycle-safe topological sorting.
  const predsById = new Map<string, Set<string>>()
  const succsById = new Map<string, Set<string>>()

  for (const node of keptRawNodes) {
    predsById.set(node.nodeId, new Set<string>())
    succsById.set(node.nodeId, new Set<string>())
  }

  const addDependency = (fromId: string, toId: string) => {
    if (fromId === toId) return

    if (!predsById.has(fromId) || !predsById.has(toId)) return
    // Guard against cycles by ensuring `fromId` is not reachable from `toId`.
    const queue: string[] = [toId]
    const seen = new Set<string>([toId])

    while (queue.length > 0) {
      const current = queue.shift()

      if (!current) continue

      if (current === fromId) return

      for (const next of succsById.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    }

    predsById.get(toId)?.add(fromId)
    succsById.get(fromId)?.add(toId)
  }

  for (const node of keptRawNodes) {
    const parentId = effectiveParentById.get(node.nodeId)

    if (parentId) addDependency(parentId, node.nodeId)

    const mergeSource = mergeSourcesByTarget.get(node.nodeId)

    if (mergeSource) addDependency(mergeSource.fromNodeId, node.nodeId)
  }

  // Deterministic Kahn's topological ordering.
  const inDegree = new Map<string, number>()

  for (const node of keptRawNodes) {
    inDegree.set(node.nodeId, predsById.get(node.nodeId)?.size ?? 0)
  }

  const compareReady = (aId: string, bId: string): number => {
    const a = rawById.get(aId)
    const b = rawById.get(bId)

    if (!a || !b) return 0

    if (a.timestamp !== undefined && b.timestamp !== undefined && a.timestamp !== b.timestamp) {
      return a.timestamp - b.timestamp
    }

    const aLane = laneByBranchId.get(a.branchId) ?? 0
    const bLane = laneByBranchId.get(b.branchId) ?? 0

    if (aLane !== bLane) return aLane - bLane

    if (a.floorIndex !== b.floorIndex) return a.floorIndex - b.floorIndex

    return (rawOrder.get(aId) ?? 0) - (rawOrder.get(bId) ?? 0)
  }

  const ready: string[] = keptRawNodes
    .filter((node) => (inDegree.get(node.nodeId) ?? 0) === 0)
    .map((node) => node.nodeId)

  const topoIds: string[] = []
  const placed = new Set<string>()

  while (ready.length > 0) {
    ready.sort(compareReady)
    const nextId = ready.shift()

    if (!nextId || placed.has(nextId)) continue
    placed.add(nextId)
    topoIds.push(nextId)

    for (const childId of succsById.get(nextId) ?? []) {
      const remaining = (inDegree.get(childId) ?? 1) - 1

      inDegree.set(childId, remaining)

      if (remaining === 0) ready.push(childId)
    }
  }

  // Append any unplaced nodes defensively (should not happen with cycle guard).
  for (const node of keptRawNodes) {
    if (!placed.has(node.nodeId)) topoIds.push(node.nodeId)
  }

  // Assign layered vertical rows so every edge satisfies `fromRow < toRow` and no two nodes share `(lane, row)`.
  const rowById = new Map<string, number>()
  const occupiedCells = new Set<string>()

  for (const nodeId of topoIds) {
    const node = rawById.get(nodeId)

    if (!node) continue
    const lane = laneByBranchId.get(node.branchId) ?? 0
    let candidateRow = 0

    for (const predId of predsById.get(nodeId) ?? []) {
      const predRow = rowById.get(predId)

      if (predRow !== undefined) candidateRow = Math.max(candidateRow, predRow + 1)
    }

    while (occupiedCells.has(`${lane}:${candidateRow}`)) {
      candidateRow += 1
    }

    rowById.set(nodeId, candidateRow)
    occupiedCells.add(`${lane}:${candidateRow}`)
  }

  const topoOrderById = new Map<string, number>()

  for (const [idx, nodeId] of topoIds.entries()) {
    topoOrderById.set(nodeId, idx)
  }

  // Build explicit edges and track fork origins / merge targets.
  const edges: DagLayoutEdge[] = []
  const forkOriginIds = new Set<string>()
  const mergeTargetIds = new Set<string>()

  for (const nodeId of topoIds) {
    const node = rawById.get(nodeId)

    if (!node) continue
    const toLane = laneByBranchId.get(node.branchId) ?? 0
    const toRow = rowById.get(nodeId) ?? 0
    const toOrder = topoOrderById.get(nodeId) ?? 0
    const parentId = effectiveParentById.get(nodeId)

    if (parentId && rowById.has(parentId)) {
      const parentNode = rawById.get(parentId)
      const fromLane = parentNode ? (laneByBranchId.get(parentNode.branchId) ?? 0) : 0
      const fromRow = rowById.get(parentId) ?? 0
      const fromOrder = topoOrderById.get(parentId) ?? 0

      const kind: DagEdgeKind =
        fromLane === toLane ? "straight" : node.kind === "merge" ? "merge" : "fork"

      if (kind === "fork") forkOriginIds.add(parentId)

      if (kind === "merge") mergeTargetIds.add(nodeId)

      edges.push({
        id: `${parentId}->${nodeId}:${kind}`,
        fromNodeId: parentId,
        toNodeId: nodeId,
        fromLane,
        toLane,
        fromRow,
        toRow,
        fromOrder,
        toOrder,
        kind,
        branchId: node.branchId,
      })
    }

    const mergeSource = mergeSourcesByTarget.get(nodeId)

    if (mergeSource && rowById.has(mergeSource.fromNodeId)) {
      const fromNode = rawById.get(mergeSource.fromNodeId)
      const fromLane = fromNode ? (laneByBranchId.get(fromNode.branchId) ?? 0) : 0
      const fromRow = rowById.get(mergeSource.fromNodeId) ?? 0
      const fromOrder = topoOrderById.get(mergeSource.fromNodeId) ?? 0

      mergeTargetIds.add(nodeId)
      edges.push({
        id: `${mergeSource.fromNodeId}->${nodeId}:merge`,
        fromNodeId: mergeSource.fromNodeId,
        toNodeId: nodeId,
        fromLane,
        toLane,
        fromRow,
        toRow,
        fromOrder,
        toOrder,
        kind: "merge",
        branchId: mergeSource.branchId,
      })
    }
  }

  const branchHeadIds = new Set<string>(headNodeIdByBranch.values())

  const nodes: DagLayoutNode[] = topoIds.flatMap((nodeId) => {
    const raw = rawById.get(nodeId)

    if (!raw) return []

    const branchRecord = branchesById.get(raw.branchId)
    const swipes = raw.swipes ?? []

    const safeSwipeIndex =
      swipes.length > 0 ? Math.max(0, Math.min(swipes.length - 1, raw.activeSwipeIndex ?? 0)) : 0

    const activeSwipeText = swipes[safeSwipeIndex] ?? ""

    const totalDiffs = Math.max(
      raw.variableDiffs.length,
      raw.totalVariableDiffCount ?? raw.variablePatchCount ?? raw.variableDiffs.length,
    )

    const title = defaultDagNodeTitle(raw)

    return [
      {
        nodeId: raw.nodeId,
        snapshotId: raw.snapshotId,
        parentNodeId: effectiveParentById.get(nodeId) ?? null,
        branchId: raw.branchId,
        branchName: branchRecord?.name ?? raw.branchId,
        isMainBranch: isMainBranchRecord(branchRecord, raw.branchId),
        isActiveBranch: raw.branchId === activeBranchId,
        isBranchHead: branchHeadIds.has(nodeId),
        isActiveHead: activeHeadNodeId === nodeId,
        isForkOrigin: forkOriginIds.has(nodeId),
        isMergeTarget: mergeTargetIds.has(nodeId) || raw.kind === "merge",
        isInheritedAncestor: branchFilter === "active" && raw.branchId !== activeBranchId,
        kind: raw.kind,
        lane: laneByBranchId.get(raw.branchId) ?? 0,
        row: rowById.get(nodeId) ?? 0,
        topoOrder: topoOrderById.get(nodeId) ?? 0,
        floorIndex: raw.floorIndex,
        chapterNumber: raw.chapterNumber,
        title,
        role: raw.role,
        speaker: raw.speaker,
        charCount: raw.charCount,
        swipes,
        activeSwipeIndex: safeSwipeIndex,
        excerpt: buildCompactExcerpt(activeSwipeText || raw.summaryNote),
        timestamp: raw.timestamp,
        variableCount: raw.variableCount,
        variablePatchCount: raw.variablePatchCount,
        variableDiffs: raw.variableDiffs,
        variableDiffsTruncated: raw.variableDiffsTruncated === true || totalDiffs > raw.variableDiffs.length,
        totalVariableDiffCount: totalDiffs,
        summaryNote: raw.summaryNote,
      },
    ]
  })

  const nodeCountByBranch = new Map<string, number>()

  for (const node of nodes) {
    nodeCountByBranch.set(node.branchId, (nodeCountByBranch.get(node.branchId) ?? 0) + 1)
  }

  const lanes: DagLaneInfo[] = orderedBranchIds.map((branchId, lane) => {
    const record = branchesById.get(branchId)

    return {
      lane,
      branchId,
      branchName: record?.name ?? branchId,
      isMain: isMainBranchRecord(record, branchId),
      isActive: branchId === activeBranchId,
      status: record?.status ?? "active",
      mode: record?.mode ?? resolvedMode,
      headSnapshotId: record?.headSnapshotId,
      nodeCount: nodeCountByBranch.get(branchId) ?? 0,
    }
  })

  const maxRow = nodes.reduce((acc, item) => Math.max(acc, item.row), 0)

  return {
    resolvedMode,
    hasWriteNodes,
    hasTavernNodes,
    usedFallback,
    activeBranchId,
    lanes,
    nodes,
    edges,
    laneCount: lanes.length,
    rowCount: nodes.length > 0 ? maxRow + 1 : 0,
  }
}

export function computeDagCanvasGeometry(
  layout: BranchDagLayout,
  config?: {
    readonly columnWidth?: number
    readonly columnGap?: number
    readonly nodeHeight?: number
    readonly rowGap?: number
    readonly paddingX?: number
    readonly paddingY?: number
  },
): DagCanvasGeometry {
  const columnWidth = config?.columnWidth ?? 232
  const columnGap = config?.columnGap ?? 44
  const nodeHeight = config?.nodeHeight ?? 88
  const rowGap = config?.rowGap ?? 36
  const paddingX = config?.paddingX ?? 20
  const paddingY = config?.paddingY ?? 20

  const nodeRects: Record<string, DagCanvasNodeRect> = {}
  const occupied = new Set<string>()
  const laneByBranch = new Map<string, number>()

  for (const laneInfo of layout.lanes) {
    laneByBranch.set(laneInfo.branchId, laneInfo.lane)
  }

  for (const node of layout.nodes) {
    const x = paddingX + node.lane * (columnWidth + columnGap)
    const y = paddingY + node.row * (nodeHeight + rowGap)

    nodeRects[node.nodeId] = { nodeId: node.nodeId, x, y, width: columnWidth, height: nodeHeight }
    occupied.add(`${node.lane}:${node.row}`)
  }

  const edgePaths: DagCanvasEdgePath[] = layout.edges.flatMap((edge) => {
    const fromRect = nodeRects[edge.fromNodeId]
    const toRect = nodeRects[edge.toNodeId]

    if (!fromRect || !toRect) return []

    const startX = fromRect.x + fromRect.width / 2
    const startY = fromRect.y + fromRect.height
    const endX = toRect.x + toRect.width / 2
    const endY = toRect.y

    const hasIntermediateObstacle =
      edge.fromLane === edge.toLane &&
      edge.toRow - edge.fromRow > 1 &&
      Array.from({ length: edge.toRow - edge.fromRow - 1 }, (_, idx) => edge.fromRow + idx + 1).some((r) =>
        occupied.has(`${edge.fromLane}:${r}`),
      )

    const edgeLane = edge.kind === "merge" ? edge.fromLane : (laneByBranch.get(edge.branchId) ?? edge.toLane)
    const laneTone = laneToneIndex(edgeLane)

    if (edge.fromLane === edge.toLane && !hasIntermediateObstacle) {
      return [
        {
          id: edge.id,
          path: `M ${startX} ${startY} L ${endX} ${endY}`,
          kind: edge.kind,
          branchId: edge.branchId,
          laneTone,
          endX,
          endY,
        },
      ]
    }

    if (hasIntermediateObstacle) {
      const detourX = fromRect.x + fromRect.width + columnGap * 0.45

      return [
        {
          id: edge.id,
          path: `M ${startX} ${startY} C ${detourX} ${startY + 20}, ${detourX} ${endY - 20}, ${endX} ${endY}`,
          kind: edge.kind,
          branchId: edge.branchId,
          laneTone,
          endX,
          endY,
        },
      ]
    }

    const midY = startY + (endY - startY) * 0.5

    return [
      {
        id: edge.id,
        path: `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`,
        kind: edge.kind,
        branchId: edge.branchId,
        laneTone,
        endX,
        endY,
      },
    ]
  })

  const width =
    layout.laneCount > 0 ? paddingX * 2 + layout.laneCount * columnWidth + (layout.laneCount - 1) * columnGap : 320

  const height =
    layout.rowCount > 0 ? paddingY * 2 + layout.rowCount * nodeHeight + (layout.rowCount - 1) * rowGap : 180

  return {
    width,
    height,
    columnWidth,
    columnGap,
    paddingX,
    paddingY,
    nodeRects,
    edgePaths,
  }
}

export function computeDagRailGeometry(
  layout: BranchDagLayout,
  config?: {
    readonly laneSpacing?: number
    readonly railPaddingX?: number
    readonly rowHeight?: number
    readonly rowGap?: number
    readonly paddingTop?: number
  },
): DagRailGeometry {
  const laneSpacing = config?.laneSpacing ?? 18
  const railPaddingX = config?.railPaddingX ?? 14
  const rowHeight = config?.rowHeight ?? 68
  const rowGap = config?.rowGap ?? 8
  const paddingTop = config?.paddingTop ?? 8

  const laneByBranch = new Map<string, number>()

  for (const laneInfo of layout.lanes) {
    laneByBranch.set(laneInfo.branchId, laneInfo.lane)
  }

  const nodeCenters: Record<string, { readonly x: number; readonly y: number }> = {}

  for (const node of layout.nodes) {
    const x = railPaddingX + node.lane * laneSpacing
    const y = paddingTop + node.topoOrder * (rowHeight + rowGap) + rowHeight / 2

    nodeCenters[node.nodeId] = { x, y }
  }

  const edgePaths: DagCanvasEdgePath[] = layout.edges.flatMap((edge) => {
    const fromPt = nodeCenters[edge.fromNodeId]
    const toPt = nodeCenters[edge.toNodeId]

    if (!fromPt || !toPt) return []

    const edgeLane = edge.kind === "merge" ? edge.fromLane : (laneByBranch.get(edge.branchId) ?? edge.toLane)
    const laneTone = laneToneIndex(edgeLane)

    if (fromPt.x === toPt.x) {
      return [
        {
          id: edge.id,
          path: `M ${fromPt.x} ${fromPt.y} L ${toPt.x} ${toPt.y}`,
          kind: edge.kind,
          branchId: edge.branchId,
          laneTone,
          endX: toPt.x,
          endY: toPt.y,
        },
      ]
    }

    const curveDrop = Math.min(26, Math.max(12, (toPt.y - fromPt.y) * 0.45))

    const path =
      edge.kind === "merge"
        ? `M ${fromPt.x} ${fromPt.y} L ${fromPt.x} ${toPt.y - curveDrop} C ${fromPt.x} ${toPt.y}, ${toPt.x} ${toPt.y - curveDrop * 0.4}, ${toPt.x} ${toPt.y}`
        : `M ${fromPt.x} ${fromPt.y} C ${fromPt.x} ${fromPt.y + curveDrop * 0.6}, ${toPt.x} ${fromPt.y + curveDrop * 0.4}, ${toPt.x} ${fromPt.y + curveDrop} L ${toPt.x} ${toPt.y}`

    return [
      {
        id: edge.id,
        path,
        kind: edge.kind,
        branchId: edge.branchId,
        laneTone,
        endX: toPt.x,
        endY: toPt.y,
      },
    ]
  })

  const railWidth = Math.max(32, railPaddingX * 2 + Math.max(0, layout.laneCount - 1) * laneSpacing)

  const height =
    layout.nodes.length > 0
      ? paddingTop * 2 + layout.nodes.length * rowHeight + (layout.nodes.length - 1) * rowGap
      : 120

  return {
    railWidth,
    height,
    rowHeight,
    rowGap,
    paddingTop,
    nodeCenters,
    edgePaths,
  }
}
