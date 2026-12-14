/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Copy-on-Write Snapshot DAG, chapter commits, tavern floor/swipe logs, branching, and merges.
 */

import { randomUUID } from "node:crypto"
import type { StoryStateStore } from "../store/story-state-store.ts"

const MAIN_BRANCH_ID = "main"
import type {
  BranchMode,
  BranchRecord,
  ExtractedFloorMessage,
  ExtractedFloorRange,
  JsonObject,
  JsonPatchOperation,
  MergeOptions,
  MergeResult,
  MergeStrategy,
  MessageRole,
  SwipeEntry,
  TimelineNode,
  VariableTree,
} from "../types.ts"
import { deepClone } from "../variables/clone.ts"
import { applyJsonPatch, diffVariableTrees } from "../variables/patch.ts"
import { threeWayMergeTrees } from "./merge.ts"

export interface CommitChapterInput {
  branchId?: string
  chapterNumber: number
  volumeNumber?: number
  title?: string
  content: string
  rawOutput?: string
  patches?: JsonPatchOperation[]
  variables?: VariableTree
  metadata?: JsonObject
}

export interface AppendFloorInput {
  role: MessageRole
  content: string
  rawOutput?: string
  title?: string
  patches?: JsonPatchOperation[]
  variables?: VariableTree
  metadata?: JsonObject
}

export interface CommitVariableCheckpointInput {
  title?: string
  patches?: JsonPatchOperation[]
  variables?: VariableTree
  metadata?: JsonObject
}

export interface AddSwipeInput {
  content: string
  rawOutput?: string
  patches?: JsonPatchOperation[]
  variables?: VariableTree
  activate?: boolean
  metadata?: JsonObject
}

export interface EditNodeOptions {
  rawOutput?: string
  patches?: JsonPatchOperation[]
  variables?: VariableTree
  title?: string | null
  metadata?: JsonObject
}

export interface ForkBranchOptions {
  mode?: BranchMode
  metadata?: JsonObject
}

export interface RollbackOptions {
  /** Delete snapshots exclusively owned by this branch that become unreachable after rollback. */
  pruneOrphans?: boolean
}

function nextBranchSequence(store: StoryStateStore, branch: BranchRecord): number {
  const ownNodes = store.getBranchTimeline(branch.id, { includeInheritedAncestors: false })
  if (ownNodes.length === 0) {
    return 1
  }
  return ownNodes[ownNodes.length - 1].sequence + 1
}

function computeNextState(
  baseVariables: VariableTree,
  patches?: JsonPatchOperation[],
  explicitVariables?: VariableTree,
): { variables: VariableTree; patchFromParent: JsonPatchOperation[] } {
  if (explicitVariables) {
    const cloned = deepClone(explicitVariables)
    return {
      variables: cloned,
      patchFromParent: diffVariableTrees(baseVariables, cloned),
    }
  }
  if (patches && patches.length > 0) {
    const patched = applyJsonPatch(baseVariables, patches)
    return {
      variables: patched,
      patchFromParent: deepClone(patches as unknown as JsonObject) as unknown as JsonPatchOperation[],
    }
  }
  return {
    variables: deepClone(baseVariables),
    patchFromParent: [],
  }
}

export class BranchManager {
  public readonly store: StoryStateStore

  constructor(store: StoryStateStore) {
    this.store = store
  }

  /**
   * Commits a main-book chapter snapshot onto a write branch (defaults to `main`).
   */
  public commitChapterSnapshot(input: CommitChapterInput): TimelineNode {
    const branchId = input.branchId ?? MAIN_BRANCH_ID
    const node = this.store.runInTransaction(() => {
      const branch = this.store.resolveBranch(branchId)
      const parent = this.store.getBranchHead(branch.id)
      const { variables, patchFromParent } = computeNextState(
        parent.variables,
        input.patches,
        input.variables,
      )
      const now = new Date().toISOString()
      const variablesHash = this.store.putVariableBlob(variables, now)
      const swipe: SwipeEntry = {
        id: `sw_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        content: input.content,
        ...(input.rawOutput !== undefined ? { rawOutput: input.rawOutput } : {}),
        createdAt: now,
        patchApplied: patchFromParent,
        variablesHash,
      }
      const seq = nextBranchSequence(this.store, branch)
      const inserted = this.store.insertSnapshot({
        branchId: branch.id,
        parentId: parent.id,
        kind: "chapter",
        sequence: seq,
        chapterNumber: input.chapterNumber,
        volumeNumber: input.volumeNumber ?? parent.volumeNumber ?? 1,
        title: input.title ?? `第${input.chapterNumber}章`,
        role: "narrator",
        swipes: [swipe],
        activeSwipeIndex: 0,
        variables,
        patchFromParent,
        metadata: input.metadata ?? {},
        createdAt: now,
      })
      this.store.updateBranchHead(branch.id, inserted.id)
      return inserted
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return node
  }

  /**
   * Appends a tavern interactive floor log node onto the target branch.
   */
  public appendFloor(branchId: string, input: AppendFloorInput): TimelineNode {
    const node = this.store.runInTransaction(() => {
      const branch = this.store.resolveBranch(branchId)
      const parent = this.store.getBranchHead(branch.id)
      const { variables, patchFromParent } = computeNextState(
        parent.variables,
        input.patches,
        input.variables,
      )
      const now = new Date().toISOString()
      const variablesHash = this.store.putVariableBlob(variables, now)
      const swipe: SwipeEntry = {
        id: `sw_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        content: input.content,
        ...(input.rawOutput !== undefined ? { rawOutput: input.rawOutput } : {}),
        createdAt: now,
        patchApplied: patchFromParent,
        variablesHash,
      }
      const seq = nextBranchSequence(this.store, branch)
      const inserted = this.store.insertSnapshot({
        branchId: branch.id,
        parentId: parent.id,
        kind: "floor",
        sequence: seq,
        chapterNumber: parent.chapterNumber,
        volumeNumber: parent.volumeNumber,
        title: input.title ?? null,
        role: input.role,
        swipes: [swipe],
        activeSwipeIndex: 0,
        variables,
        patchFromParent,
        metadata: input.metadata ?? {},
        createdAt: now,
      })
      this.store.updateBranchHead(branch.id, inserted.id)
      return inserted
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return node
  }

  /**
   * Commits a variable-only checkpoint snapshot onto a branch without appending an RP floor.
   * Supports instant undo via `rollbackBranch(branchId, head.parentId)`.
   */
  public commitVariableCheckpoint(
    branchId: string,
    input: CommitVariableCheckpointInput,
  ): TimelineNode {
    const node = this.store.runInTransaction(() => {
      const branch = this.store.resolveBranch(branchId)
      const parent = this.store.getBranchHead(branch.id)
      const { variables, patchFromParent } = computeNextState(
        parent.variables,
        input.patches,
        input.variables,
      )
      const now = new Date().toISOString()
      const variablesHash = this.store.putVariableBlob(variables, now)
      const label = input.title?.trim() || "Manual variable patch"
      const swipe: SwipeEntry = {
        id: `sw_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        content: label,
        createdAt: now,
        patchApplied: patchFromParent,
        variablesHash,
      }
      const seq = nextBranchSequence(this.store, branch)
      const inserted = this.store.insertSnapshot({
        branchId: branch.id,
        parentId: parent.id,
        kind: "checkpoint",
        sequence: seq,
        chapterNumber: parent.chapterNumber,
        volumeNumber: parent.volumeNumber,
        title: label,
        role: "system",
        swipes: [swipe],
        activeSwipeIndex: 0,
        variables,
        patchFromParent,
        metadata: input.metadata ?? {},
        createdAt: now,
      })
      this.store.updateBranchHead(branch.id, inserted.id)
      return inserted
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return node
  }

  /**
   * Adds an alternate swipe generation to an existing floor/chapter node.
   * Each swipe stores its own Copy-on-Write `variablesHash` derived from the node's parent state.
   */
  public addSwipe(nodeId: string, input: AddSwipeInput): TimelineNode {
    const updated = this.store.runInTransaction(() => {
      const node = this.store.getSnapshot(nodeId)
      if (!node) {
        throw new Error(`Snapshot node not found: "${nodeId}"`)
      }
      const parentVars = node.parentId
        ? (this.store.getSnapshot(node.parentId)?.variables ?? node.variables)
        : node.variables
      const { variables, patchFromParent } = computeNextState(
        parentVars,
        input.patches,
        input.variables,
      )
      const now = new Date().toISOString()
      const variablesHash = this.store.putVariableBlob(variables, now)
      const newSwipe: SwipeEntry = {
        id: `sw_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        content: input.content,
        ...(input.rawOutput !== undefined ? { rawOutput: input.rawOutput } : {}),
        createdAt: now,
        patchApplied: patchFromParent,
        variablesHash,
        ...(input.metadata ? { metadata: input.metadata } : {}),
      }
      const swipes = [...node.swipes, newSwipe]
      const activate = input.activate ?? true

      if (activate) {
        return this.store.updateSnapshotRecord(node.id, {
          swipes,
          activeSwipeIndex: swipes.length - 1,
          variables,
          patchFromParent,
        })
      }
      return this.store.updateSnapshotRecord(node.id, { swipes })
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return updated
  }

  /**
   * Switches a node's active swipe index and restores that swipe's associated variable snapshot.
   */
  public switchSwipe(nodeId: string, swipeIndex: number): TimelineNode {
    const updated = this.store.runInTransaction(() => {
      const node = this.store.getSnapshot(nodeId)
      if (!node) {
        throw new Error(`Snapshot node not found: "${nodeId}"`)
      }
      if (!Number.isInteger(swipeIndex) || swipeIndex < 0 || swipeIndex >= node.swipes.length) {
        throw new Error(
          `Swipe index ${swipeIndex} out of bounds for node "${nodeId}" (swipes=${node.swipes.length})`,
        )
      }
      const swipe = node.swipes[swipeIndex]
      const targetHash = swipe.variablesHash ?? node.variablesHash
      const targetVars = this.store.getVariableBlob(targetHash)
      const parentVars = node.parentId
        ? (this.store.getSnapshot(node.parentId)?.variables ?? targetVars)
        : targetVars
      const patchFromParent = swipe.patchApplied ?? diffVariableTrees(parentVars, targetVars)

      return this.store.updateSnapshotRecord(node.id, {
        activeSwipeIndex: swipeIndex,
        variablesHash: targetHash,
        patchFromParent,
      })
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return updated
  }

  /**
   * Edits the content (and optionally variable state) of a node's active swipe.
   */
  public editNodeContent(
    nodeId: string,
    content: string,
    options?: EditNodeOptions,
  ): TimelineNode {
    const updated = this.store.runInTransaction(() => {
      const node = this.store.getSnapshot(nodeId)
      if (!node) {
        throw new Error(`Snapshot node not found: "${nodeId}"`)
      }
      const now = new Date().toISOString()
      const swipes = node.swipes.map((s) => ({ ...s }))
      if (swipes.length === 0) {
        swipes.push({
          id: `sw_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          content,
          createdAt: now,
          variablesHash: node.variablesHash,
        })
      }
      const idx = Math.min(Math.max(0, node.activeSwipeIndex), swipes.length - 1)
      let nextVars = node.variables
      let nextPatch = node.patchFromParent
      let nextHash = node.variablesHash

      if (options?.variables || options?.patches) {
        const parentVars = node.parentId
          ? (this.store.getSnapshot(node.parentId)?.variables ?? node.variables)
          : node.variables
        const computed = computeNextState(parentVars, options.patches, options.variables)
        nextVars = computed.variables
        nextPatch = computed.patchFromParent
        nextHash = this.store.putVariableBlob(nextVars, now)
      }

      swipes[idx] = {
        ...swipes[idx],
        content,
        ...(options?.rawOutput !== undefined ? { rawOutput: options.rawOutput } : {}),
        updatedAt: now,
        patchApplied: nextPatch,
        variablesHash: nextHash,
      }

      return this.store.updateSnapshotRecord(node.id, {
        swipes,
        activeSwipeIndex: idx,
        variablesHash: nextHash,
        patchFromParent: nextPatch,
        ...(options?.title !== undefined ? { title: options.title } : {}),
        ...(options?.metadata !== undefined ? { metadata: options.metadata } : {}),
      })
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return updated
  }

  /**
   * Rolls a branch head pointer back to an earlier snapshot along its lineage.
   */
  public rollbackBranch(
    branchId: string,
    targetSnapshotId: string,
    options?: RollbackOptions,
  ): TimelineNode {
    const target = this.store.runInTransaction(() => {
      const branch = this.store.resolveBranch(branchId)
      const targetSnap = this.store.getSnapshot(targetSnapshotId)
      if (!targetSnap) {
        throw new Error(`Target rollback snapshot not found: "${targetSnapshotId}"`)
      }
      const currentChain = this.store.getAncestryChain(branch.headSnapshotId)
      const targetIdx = currentChain.findIndex((n) => n.id === targetSnapshotId)
      if (targetIdx === -1) {
        throw new Error(
          `Snapshot "${targetSnapshotId}" is not in the active ancestry of branch "${branch.name}"`,
        )
      }

      this.store.updateBranchHead(branch.id, targetSnapshotId)

      if (options?.pruneOrphans) {
        // Collect all snapshots still reachable by ANY branch head
        const protectedIds = new Set<string>()
        for (const br of this.store.listBranches()) {
          for (const n of this.store.getAncestryChain(br.headSnapshotId)) {
            protectedIds.add(n.id)
          }
        }
        const candidates = this.store
          .listAllSnapshotsOnBranch(branch.id)
          .filter((n) => !protectedIds.has(n.id))
          .map((n) => n.id)
        this.store.deleteSnapshotsByIds(candidates)
      }

      return this.store.getSnapshot(targetSnapshotId)!
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return target
  }

  /**
   * Copy-on-Write branch fork from any snapshot ID without duplicating variable blobs
   * or mutating `main`.
   */
  public forkBranch(
    fromSnapshotId: string,
    branchName: string,
    options?: ForkBranchOptions,
  ): BranchRecord {
    const trimmedName = branchName.trim()
    if (!trimmedName) {
      throw new Error("Branch name cannot be empty")
    }

    const branch = this.store.runInTransaction(() => {
      const sourceSnap = this.store.getSnapshot(fromSnapshotId)
      if (!sourceSnap) {
        throw new Error(`Cannot fork: snapshot "${fromSnapshotId}" does not exist`)
      }
      if (this.store.getBranchByName(trimmedName)) {
        throw new Error(`Branch name already exists: "${trimmedName}"`)
      }
      return this.store.createBranchRecord({
        name: trimmedName,
        headSnapshotId: sourceSnap.id,
        forkedFromSnapshotId: sourceSnap.id,
        forkedFromBranchId: sourceSnap.branchId,
        mode: options?.mode ?? "tavern",
        status: "active",
        metadata: options?.metadata ?? {},
      })
    })

    if (this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return branch
  }

  /**
   * Extracts an inclusive range of floor nodes `[fromFloor, toFloor]` from a branch
   * for distilling into a chapter outline (`细纲`) or polishing into main-book prose (`正文`).
   */
  public extractFloorRange(
    branchId: string,
    fromFloor: number,
    toFloor: number,
  ): ExtractedFloorRange {
    if (!Number.isInteger(fromFloor) || !Number.isInteger(toFloor) || fromFloor > toFloor) {
      throw new Error(`Invalid floor range [${fromFloor}, ${toFloor}]`)
    }

    const branch = this.store.resolveBranch(branchId)
    const timeline = this.store.getBranchTimeline(branch.id, { includeInheritedAncestors: false })
    const selected = timeline.filter(
      (node) => node.sequence >= fromFloor && node.sequence <= toFloor,
    )

    if (selected.length === 0) {
      throw new Error(
        `No nodes found in floor range [${fromFloor}, ${toFloor}] on branch "${branch.name}"`,
      )
    }

    const firstNode = selected[0]
    const lastNode = selected[selected.length - 1]
    const startParent = firstNode.parentId ? this.store.getSnapshot(firstNode.parentId) : null
    const startVariables = startParent ? startParent.variables : firstNode.variables
    const endVariables = lastNode.variables
    const variableDiff = diffVariableTrees(startVariables, endVariables)

    const messages: ExtractedFloorMessage[] = selected.map((node) => {
      const activeSwipe = node.swipes[node.activeSwipeIndex] ?? node.swipes[0]
      return {
        floor: node.sequence,
        nodeId: node.id,
        role: node.role ?? "narrator",
        content: activeSwipe?.content ?? "",
        title: node.title,
        createdAt: node.createdAt,
      }
    })

    const combinedText = messages
      .map((m) => `[#${m.floor} ${m.role}] ${m.content.trim()}`)
      .join("\n\n")

    const outlineLines: string[] = [
      `# 剧场提炼细纲种子（分支：${branch.name}，楼层 #${fromFloor}–#${toFloor}）`,
      "",
      "## 剧情推进节点",
    ]
    for (const msg of messages) {
      const snippet = msg.content.replace(/\s+/g, " ").trim().slice(0, 120)
      outlineLines.push(`- [楼层 #${msg.floor} / ${msg.role}] ${snippet}`)
    }
    if (variableDiff.length > 0) {
      outlineLines.push("", "## 关键状态变更（RFC 6902 Diff）")
      for (const op of variableDiff) {
        const valPart = "value" in op ? ` => ${JSON.stringify(op.value)}` : ""
        outlineLines.push(`- ${op.op.toUpperCase()} \`${op.path}\`${valPart}`)
      }
    }

    return {
      branchId: branch.id,
      branchName: branch.name,
      fromFloor,
      toFloor,
      nodes: selected,
      messages,
      combinedText,
      startVariables,
      endVariables,
      variableDiff,
      suggestedOutlineSeed: outlineLines.join("\n"),
    }
  }

  /**
   * Merges variable changes from a forked branch back into `main` using 3-way LCA diff
   * with structured conflict detection and configurable resolution strategy.
   */
  public mergeVariablesToMain(
    branchId: string,
    strategy: MergeStrategy = "three-way",
    options?: MergeOptions,
  ): MergeResult {
    const result = this.store.runInTransaction(() => {
      const mainBranch = this.store.resolveBranch(MAIN_BRANCH_ID)
      const sourceBranch = this.store.resolveBranch(branchId)
      if (sourceBranch.id === mainBranch.id) {
        throw new Error("Cannot merge main branch into itself")
      }

      const mainHead = this.store.getBranchHead(mainBranch.id)
      const branchHead = this.store.getBranchHead(sourceBranch.id)
      const lca = this.store.findLowestCommonAncestor(mainHead.id, branchHead.id)
      if (!lca) {
        throw new Error(
          `Branches "${mainBranch.name}" and "${sourceBranch.name}" share no common ancestor`,
        )
      }

      const mergeOutput = threeWayMergeTrees(
        lca.variables,
        mainHead.variables,
        branchHead.variables,
        strategy,
        options?.conflictResolutions,
      )

      if (mergeOutput.hasUnresolvedConflicts) {
        return {
          merged: false,
          strategy,
          baseSnapshotId: lca.id,
          mainHeadBeforeId: mainHead.id,
          branchHeadId: branchHead.id,
          appliedPatches: [],
          conflicts: mergeOutput.conflicts,
        } satisfies MergeResult
      }

      const appliedPatches = diffVariableTrees(mainHead.variables, mergeOutput.merged)
      const now = new Date().toISOString()
      const variablesHash = this.store.putVariableBlob(mergeOutput.merged, now)
      const seq = nextBranchSequence(this.store, mainBranch)
      const mergeSwipe: SwipeEntry = {
        id: `sw_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        content:
          options?.commitTitle ??
          `Merged variables from branch "${sourceBranch.name}" (${strategy})`,
        createdAt: now,
        patchApplied: appliedPatches,
        variablesHash,
      }

      const newMainSnap = this.store.insertSnapshot({
        branchId: mainBranch.id,
        parentId: mainHead.id,
        kind: "merge",
        sequence: seq,
        chapterNumber: mainHead.chapterNumber,
        volumeNumber: mainHead.volumeNumber,
        title: options?.commitTitle ?? `Merge ${sourceBranch.name} -> main`,
        role: "system",
        swipes: [mergeSwipe],
        activeSwipeIndex: 0,
        variables: mergeOutput.merged,
        patchFromParent: appliedPatches,
        metadata: {
          mergedFromBranchId: sourceBranch.id,
          mergedFromBranchName: sourceBranch.name,
          mergedFromSnapshotId: branchHead.id,
          baseSnapshotId: lca.id,
          strategy,
          ...(options?.metadata ?? {}),
        },
        createdAt: now,
      })

      this.store.updateBranchHead(mainBranch.id, newMainSnap.id)
      if (options?.markBranchMerged ?? true) {
        this.store.updateBranchStatus(sourceBranch.id, "merged")
      }

      return {
        merged: true,
        strategy,
        baseSnapshotId: lca.id,
        mainHeadBeforeId: mainHead.id,
        branchHeadId: branchHead.id,
        newMainSnapshotId: newMainSnap.id,
        appliedPatches,
        conflicts: mergeOutput.conflicts,
        mergedVariables: mergeOutput.merged,
      } satisfies MergeResult
    })

    if (result.merged && this.store.autoSyncFiles) {
      this.store.syncDerivedViews()
    }
    return result
  }
}
