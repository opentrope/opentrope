/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Versioned SQLite + Filesystem narrative state store powered by bun:sqlite.
 */

import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import {
  BranchManager,
  type AddSwipeInput,
  type AppendFloorInput,
  type CommitChapterInput,
  type CommitVariableCheckpointInput,
  type EditNodeOptions,
  type ForkBranchOptions,
  type RollbackOptions,
} from "../branches/dag.ts"
import type {
  BranchMode,
  BranchRecord,
  BranchStatus,
  ExtractedFloorRange,
  JsonObject,
  JsonPatchOperation,
  MergeOptions,
  MergeResult,
  MergeStrategy,
  MessageRole,
  NodeKind,
  PlotSummaryRecord,
  SummaryLevel,
  SwipeEntry,
  TimelineNode,
  VariableTree,
} from "../types.ts"
import { canonicalJson, deepClone, hashVariableTree } from "../variables/clone.ts"
import { createDefaultNovelSchema } from "../variables/schema.ts"
import { syncDerivedFiles, type DerivedFilePaths } from "./fs-sync.ts"
import { initializeDatabaseSchema } from "./sqlite-schema.ts"

export const MAIN_BRANCH_ID = "main"
export const MAIN_BRANCH_NAME = "main"

export interface StoryStateStoreOptions {
  /** Root directory of a novel project. Defaults `trackingDir` to `<projectRoot>/追踪`. */
  projectRoot?: string
  /** Explicit directory for tracking artifacts (`state.db`, `variables.current.json`, `summaries.md`, `上下文.md`). */
  trackingDir?: string
  /** Explicit SQLite database file path. Overrides `<trackingDir>/state.db`. */
  dbPath?: string
  /** Run SQLite purely in memory (`:memory:`). */
  inMemory?: boolean
  /** Automatically write derived JSON/Markdown views after state mutations. Defaults to true when `trackingDir` is set. */
  autoSyncFiles?: boolean
  /** Initial variable tree when creating a brand-new database. Defaults to `createDefaultNovelSchema()`. */
  initialVariables?: VariableTree
}

interface SnapshotRow {
  id: string
  branch_id: string
  parent_id: string | null
  kind: string
  sequence: number
  chapter_number: number | null
  volume_number: number | null
  title: string | null
  role: string | null
  swipes_json: string
  active_swipe_index: number
  variables_hash: string
  patch_from_parent_json: string
  metadata_json: string
  created_at: string
  updated_at: string
}

interface BranchRow {
  id: string
  name: string
  head_snapshot_id: string
  forked_from_snapshot_id: string | null
  forked_from_branch_id: string | null
  mode: string
  status: string
  metadata_json: string
  created_at: string
  updated_at: string
}

interface SummaryRow {
  id: string
  branch_id: string
  level: string
  volume_number: number | null
  chapter_number: number | null
  from_chapter: number | null
  to_chapter: number | null
  from_floor: number | null
  to_floor: number | null
  title: string
  content: string
  key_facts_json: string
  token_estimate: number
  source_snapshot_ids_json: string
  created_at: string
  updated_at: string
}

export interface InsertSnapshotRecord {
  id?: string
  branchId: string
  parentId: string | null
  kind: NodeKind
  sequence: number
  chapterNumber?: number | null
  volumeNumber?: number | null
  title?: string | null
  role?: MessageRole | null
  swipes: SwipeEntry[]
  activeSwipeIndex: number
  variables: VariableTree
  patchFromParent: JsonPatchOperation[]
  metadata?: JsonObject
  createdAt?: string
  updatedAt?: string
}

export interface UpsertSummaryInput {
  id?: string
  branchId: string
  level: SummaryLevel
  volumeNumber?: number | null
  chapterNumber?: number | null
  fromChapter?: number | null
  toChapter?: number | null
  fromFloor?: number | null
  toFloor?: number | null
  title: string
  content: string
  keyFacts?: string[]
  tokenEstimate: number
  sourceSnapshotIds?: string[]
}

export class StoryStateStore {
  public readonly db: Database
  public readonly trackingDir: string | null
  public readonly dbPath: string
  public readonly autoSyncFiles: boolean
  private closed = false

  constructor(options: StoryStateStoreOptions = {}) {
    const resolvedTrackingDir =
      options.trackingDir ?? (options.projectRoot ? join(options.projectRoot, "追踪") : null)
    const isInMemory = options.inMemory ?? (!options.dbPath && !resolvedTrackingDir)
    const resolvedDbPath = isInMemory
      ? ":memory:"
      : (options.dbPath ?? join(resolvedTrackingDir!, "state.db"))

    this.trackingDir = resolvedTrackingDir
    this.dbPath = resolvedDbPath
    this.autoSyncFiles = options.autoSyncFiles ?? resolvedTrackingDir !== null

    if (!isInMemory) {
      mkdirSync(dirname(resolvedDbPath), { recursive: true })
    }

    this.db = new Database(resolvedDbPath, { create: true })
    initializeDatabaseSchema(this.db, isInMemory)

    this.ensureMainBranchInitialized(
      options.initialVariables ?? (createDefaultNovelSchema() as unknown as VariableTree),
    )

    if (this.autoSyncFiles && this.trackingDir) {
      this.syncDerivedViews()
    }
  }

  private ensureMainBranchInitialized(initialVariables: VariableTree): void {
    const existing = this.getBranch(MAIN_BRANCH_ID)
    if (existing) {
      return
    }
    const now = new Date().toISOString()
    const initSnapshotId = `snap_${randomUUID().replace(/-/g, "").slice(0, 16)}`

    this.runInTransaction(() => {
      const hash = this.putVariableBlob(initialVariables, now)
      this.db
        .query(
          `INSERT INTO snapshots (
            id, branch_id, parent_id, kind, sequence, chapter_number, volume_number,
            title, role, swipes_json, active_swipe_index, variables_hash,
            patch_from_parent_json, metadata_json, created_at, updated_at
          ) VALUES (?, ?, NULL, 'init', 0, NULL, NULL, 'Initial State', NULL, '[]', 0, ?, '[]', '{}', ?, ?)`,
        )
        .run(initSnapshotId, MAIN_BRANCH_ID, hash, now, now)

      this.db
        .query(
          `INSERT INTO branches (
            id, name, head_snapshot_id, forked_from_snapshot_id, forked_from_branch_id,
            mode, status, metadata_json, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, NULL, 'write', 'active', '{}', ?, ?)`,
        )
        .run(MAIN_BRANCH_ID, MAIN_BRANCH_NAME, initSnapshotId, now, now)
    })
  }

  public runInTransaction<T>(fn: () => T): T {
    return this.db.transaction(fn)()
  }

  // -------------------------------------------------------------------------
  // Content-Addressed CoW Variable Blobs
  // -------------------------------------------------------------------------

  public putVariableBlob(tree: VariableTree, timestamp?: string): string {
    const hash = hashVariableTree(tree)
    const existing = this.db
      .query<{ hash: string }, [string]>("SELECT hash FROM variable_blobs WHERE hash = ?")
      .get(hash)
    if (!existing) {
      this.db
        .query("INSERT INTO variable_blobs (hash, json, created_at) VALUES (?, ?, ?)")
        .run(hash, canonicalJson(tree), timestamp ?? new Date().toISOString())
    }
    return hash
  }

  public getVariableBlob(hash: string): VariableTree {
    const row = this.db
      .query<{ json: string }, [string]>("SELECT json FROM variable_blobs WHERE hash = ?")
      .get(hash)
    if (!row) {
      throw new Error(`Missing variable blob for hash "${hash}"`)
    }
    return deepClone(JSON.parse(row.json) as VariableTree)
  }

  public countVariableBlobs(): number {
    const row = this.db
      .query<{ count: number }, []>("SELECT COUNT(*) as count FROM variable_blobs")
      .get()
    return row?.count ?? 0
  }

  // -------------------------------------------------------------------------
  // Branches
  // -------------------------------------------------------------------------

  private mapBranchRow(row: BranchRow): BranchRecord {
    return {
      id: row.id,
      name: row.name,
      headSnapshotId: row.head_snapshot_id,
      forkedFromSnapshotId: row.forked_from_snapshot_id,
      forkedFromBranchId: row.forked_from_branch_id,
      mode: row.mode as BranchMode,
      status: row.status as BranchStatus,
      metadata: JSON.parse(row.metadata_json) as JsonObject,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  public getBranch(branchId: string): BranchRecord | null {
    const row = this.db
      .query<BranchRow, [string]>("SELECT * FROM branches WHERE id = ?")
      .get(branchId)
    return row ? this.mapBranchRow(row) : null
  }

  public getBranchByName(name: string): BranchRecord | null {
    const row = this.db
      .query<BranchRow, [string]>("SELECT * FROM branches WHERE name = ?")
      .get(name)
    return row ? this.mapBranchRow(row) : null
  }

  public resolveBranch(idOrName: string): BranchRecord {
    const found = this.getBranch(idOrName) ?? this.getBranchByName(idOrName)
    if (!found) {
      throw new Error(`Branch not found: "${idOrName}"`)
    }
    return found
  }

  public listBranches(): BranchRecord[] {
    const rows = this.db
      .query<BranchRow, []>("SELECT * FROM branches ORDER BY created_at ASC")
      .all()
    return rows.map((r) => this.mapBranchRow(r))
  }

  public createBranchRecord(input: {
    id?: string
    name: string
    headSnapshotId: string
    forkedFromSnapshotId: string | null
    forkedFromBranchId: string | null
    mode: BranchMode
    status?: BranchStatus
    metadata?: JsonObject
  }): BranchRecord {
    const now = new Date().toISOString()
    const id = input.id ?? `br_${randomUUID().replace(/-/g, "").slice(0, 12)}`
    const status = input.status ?? "active"
    const metadata = input.metadata ?? {}

    this.db
      .query(
        `INSERT INTO branches (
          id, name, head_snapshot_id, forked_from_snapshot_id, forked_from_branch_id,
          mode, status, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.headSnapshotId,
        input.forkedFromSnapshotId,
        input.forkedFromBranchId,
        input.mode,
        status,
        JSON.stringify(metadata),
        now,
        now,
      )

    return {
      id,
      name: input.name,
      headSnapshotId: input.headSnapshotId,
      forkedFromSnapshotId: input.forkedFromSnapshotId,
      forkedFromBranchId: input.forkedFromBranchId,
      mode: input.mode,
      status,
      metadata: deepClone(metadata),
      createdAt: now,
      updatedAt: now,
    }
  }

  public updateBranchHead(branchId: string, headSnapshotId: string, status?: BranchStatus): BranchRecord {
    const now = new Date().toISOString()
    if (status) {
      this.db
        .query("UPDATE branches SET head_snapshot_id = ?, status = ?, updated_at = ? WHERE id = ?")
        .run(headSnapshotId, status, now, branchId)
    } else {
      this.db
        .query("UPDATE branches SET head_snapshot_id = ?, updated_at = ? WHERE id = ?")
        .run(headSnapshotId, now, branchId)
    }
    return this.resolveBranch(branchId)
  }

  public updateBranchStatus(branchId: string, status: BranchStatus): BranchRecord {
    const now = new Date().toISOString()
    this.db
      .query("UPDATE branches SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, now, branchId)
    return this.resolveBranch(branchId)
  }

  // -------------------------------------------------------------------------
  // Snapshots / Timeline Nodes
  // -------------------------------------------------------------------------

  private mapSnapshotRow(row: SnapshotRow): TimelineNode {
    const variables = this.getVariableBlob(row.variables_hash)
    return {
      id: row.id,
      branchId: row.branch_id,
      parentId: row.parent_id,
      kind: row.kind as NodeKind,
      sequence: row.sequence,
      chapterNumber: row.chapter_number,
      volumeNumber: row.volume_number,
      title: row.title,
      role: row.role as MessageRole | null,
      swipes: JSON.parse(row.swipes_json) as SwipeEntry[],
      activeSwipeIndex: row.active_swipe_index,
      variablesHash: row.variables_hash,
      variables,
      patchFromParent: JSON.parse(row.patch_from_parent_json) as JsonPatchOperation[],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      metadata: JSON.parse(row.metadata_json) as JsonObject,
    }
  }

  public insertSnapshot(input: InsertSnapshotRecord): TimelineNode {
    const now = input.createdAt ?? new Date().toISOString()
    const updatedAt = input.updatedAt ?? now
    const id = input.id ?? `snap_${randomUUID().replace(/-/g, "").slice(0, 16)}`
    const variablesHash = this.putVariableBlob(input.variables, now)

    this.db
      .query(
        `INSERT INTO snapshots (
          id, branch_id, parent_id, kind, sequence, chapter_number, volume_number,
          title, role, swipes_json, active_swipe_index, variables_hash,
          patch_from_parent_json, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.branchId,
        input.parentId,
        input.kind,
        input.sequence,
        input.chapterNumber ?? null,
        input.volumeNumber ?? null,
        input.title ?? null,
        input.role ?? null,
        JSON.stringify(input.swipes),
        input.activeSwipeIndex,
        variablesHash,
        JSON.stringify(input.patchFromParent),
        JSON.stringify(input.metadata ?? {}),
        now,
        updatedAt,
      )

    return this.getSnapshot(id)!
  }

  public updateSnapshotRecord(
    snapshotId: string,
    patch: {
      swipes?: SwipeEntry[]
      activeSwipeIndex?: number
      variables?: VariableTree
      variablesHash?: string
      patchFromParent?: JsonPatchOperation[]
      title?: string | null
      metadata?: JsonObject
    },
  ): TimelineNode {
    const existing = this.getSnapshot(snapshotId)
    if (!existing) {
      throw new Error(`Snapshot not found: "${snapshotId}"`)
    }
    const now = new Date().toISOString()
    const variablesHash = patch.variables
      ? this.putVariableBlob(patch.variables, now)
      : (patch.variablesHash ?? existing.variablesHash)

    this.db
      .query(
        `UPDATE snapshots
         SET swipes_json = ?, active_swipe_index = ?, variables_hash = ?,
             patch_from_parent_json = ?, title = ?, metadata_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        JSON.stringify(patch.swipes ?? existing.swipes),
        patch.activeSwipeIndex ?? existing.activeSwipeIndex,
        variablesHash,
        JSON.stringify(patch.patchFromParent ?? existing.patchFromParent),
        patch.title !== undefined ? patch.title : existing.title,
        JSON.stringify(patch.metadata ?? existing.metadata),
        now,
        snapshotId,
      )

    return this.getSnapshot(snapshotId)!
  }

  public deleteSnapshotsByIds(snapshotIds: readonly string[]): void {
    if (snapshotIds.length === 0) return
    const stmt = this.db.query("DELETE FROM snapshots WHERE id = ?")
    for (const id of snapshotIds) {
      stmt.run(id)
    }
  }

  public getSnapshot(snapshotId: string): TimelineNode | null {
    const row = this.db
      .query<SnapshotRow, [string]>("SELECT * FROM snapshots WHERE id = ?")
      .get(snapshotId)
    return row ? this.mapSnapshotRow(row) : null
  }

  public getBranchHead(branchId: string = MAIN_BRANCH_ID): TimelineNode {
    const branch = this.resolveBranch(branchId)
    const snap = this.getSnapshot(branch.headSnapshotId)
    if (!snap) {
      throw new Error(`Head snapshot "${branch.headSnapshotId}" missing for branch "${branch.name}"`)
    }
    return snap
  }

  /**
   * Walks the parent pointers from `snapshotId` back to the DAG root, returning
   * nodes ordered oldest -> newest (root -> snapshotId).
   */
  public getAncestryChain(snapshotId: string): TimelineNode[] {
    const chain: TimelineNode[] = []
    const visited = new Set<string>()
    let cursor: string | null = snapshotId

    while (cursor) {
      if (visited.has(cursor)) {
        throw new Error(`Cycle detected in snapshot DAG at "${cursor}"`)
      }
      visited.add(cursor)
      const node = this.getSnapshot(cursor)
      if (!node) {
        throw new Error(`Broken parent link in snapshot DAG: "${cursor}"`)
      }
      chain.push(node)
      cursor = node.parentId
    }

    chain.reverse()
    return chain
  }

  /**
   * Lists the active linear history of a branch (from root or fork point up to current head).
   */
  public getBranchTimeline(
    branchId: string = MAIN_BRANCH_ID,
    options?: { includeInheritedAncestors?: boolean },
  ): TimelineNode[] {
    const branch = this.resolveBranch(branchId)
    const chain = this.getAncestryChain(branch.headSnapshotId)
    if (options?.includeInheritedAncestors) {
      return chain
    }
    return chain.filter((node) => node.branchId === branch.id)
  }

  public listAllSnapshotsOnBranch(branchId: string): TimelineNode[] {
    const branch = this.resolveBranch(branchId)
    const rows = this.db
      .query<SnapshotRow, [string]>(
        "SELECT * FROM snapshots WHERE branch_id = ? ORDER BY sequence ASC, created_at ASC",
      )
      .all(branch.id)
    return rows.map((r) => this.mapSnapshotRow(r))
  }

  /**
   * Finds the lowest common ancestor snapshot between two snapshot IDs in the DAG.
   */
  public findLowestCommonAncestor(snapshotA: string, snapshotB: string): TimelineNode | null {
    const chainA = this.getAncestryChain(snapshotA)
    const ancestorsA = new Set(chainA.map((n) => n.id))
    const chainB = this.getAncestryChain(snapshotB)

    for (let i = chainB.length - 1; i >= 0; i--) {
      if (ancestorsA.has(chainB[i].id)) {
        return chainB[i]
      }
    }
    return null
  }

  // -------------------------------------------------------------------------
  // Hierarchical Summaries Storage
  // -------------------------------------------------------------------------

  private mapSummaryRow(row: SummaryRow): PlotSummaryRecord {
    return {
      id: row.id,
      branchId: row.branch_id,
      level: row.level as SummaryLevel,
      volumeNumber: row.volume_number,
      chapterNumber: row.chapter_number,
      fromChapter: row.from_chapter,
      toChapter: row.to_chapter,
      fromFloor: row.from_floor,
      toFloor: row.to_floor,
      title: row.title,
      content: row.content,
      keyFacts: JSON.parse(row.key_facts_json) as string[],
      tokenEstimate: row.token_estimate,
      sourceSnapshotIds: JSON.parse(row.source_snapshot_ids_json) as string[],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  public upsertSummary(input: UpsertSummaryInput): PlotSummaryRecord {
    const now = new Date().toISOString()
    const id = input.id ?? `sum_${randomUUID().replace(/-/g, "").slice(0, 14)}`

    this.db
      .query(
        `INSERT INTO summaries (
          id, branch_id, level, volume_number, chapter_number, from_chapter, to_chapter,
          from_floor, to_floor, title, content, key_facts_json, token_estimate,
          source_snapshot_ids_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          content = excluded.content,
          key_facts_json = excluded.key_facts_json,
          token_estimate = excluded.token_estimate,
          source_snapshot_ids_json = excluded.source_snapshot_ids_json,
          volume_number = excluded.volume_number,
          chapter_number = excluded.chapter_number,
          from_chapter = excluded.from_chapter,
          to_chapter = excluded.to_chapter,
          from_floor = excluded.from_floor,
          to_floor = excluded.to_floor,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.branchId,
        input.level,
        input.volumeNumber ?? null,
        input.chapterNumber ?? null,
        input.fromChapter ?? null,
        input.toChapter ?? null,
        input.fromFloor ?? null,
        input.toFloor ?? null,
        input.title,
        input.content,
        JSON.stringify(input.keyFacts ?? []),
        input.tokenEstimate,
        JSON.stringify(input.sourceSnapshotIds ?? []),
        now,
        now,
      )

    const record = this.getSummary(id)!
    if (this.autoSyncFiles && this.trackingDir && input.branchId === MAIN_BRANCH_ID) {
      this.syncDerivedViews()
    }
    return record
  }

  public getSummary(summaryId: string): PlotSummaryRecord | null {
    const row = this.db
      .query<SummaryRow, [string]>("SELECT * FROM summaries WHERE id = ?")
      .get(summaryId)
    return row ? this.mapSummaryRow(row) : null
  }

  public listSummaries(
    branchId: string = MAIN_BRANCH_ID,
    level?: SummaryLevel,
  ): PlotSummaryRecord[] {
    const rows = level
      ? this.db
          .query<SummaryRow, [string, string]>(
            `SELECT * FROM summaries WHERE branch_id = ? AND level = ?
             ORDER BY COALESCE(volume_number, 0) ASC, COALESCE(chapter_number, 0) ASC,
                      COALESCE(from_floor, 0) ASC, created_at ASC`,
          )
          .all(branchId, level)
      : this.db
          .query<SummaryRow, [string]>(
            `SELECT * FROM summaries WHERE branch_id = ?
             ORDER BY COALESCE(volume_number, 0) ASC, COALESCE(chapter_number, 0) ASC,
                      COALESCE(from_floor, 0) ASC, created_at ASC`,
          )
          .all(branchId)
    return rows.map((r) => this.mapSummaryRow(r))
  }

  public deleteSummary(summaryId: string): void {
    const existing = this.getSummary(summaryId)
    if (!existing) return
    this.db.query("DELETE FROM summaries WHERE id = ?").run(summaryId)
    if (this.autoSyncFiles && this.trackingDir && existing.branchId === MAIN_BRANCH_ID) {
      this.syncDerivedViews()
    }
  }

  // -------------------------------------------------------------------------
  // Custom xbgetvar Overrides
  // -------------------------------------------------------------------------

  public setCustomOverride(key: string, value: string): void {
    const now = new Date().toISOString()
    this.db
      .query(
        `INSERT INTO custom_overrides (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, now)
  }

  public getCustomOverrides(): Record<string, string> {
    const rows = this.db
      .query<{ key: string; value: string }, []>("SELECT key, value FROM custom_overrides")
      .all()
    const map: Record<string, string> = {}
    for (const row of rows) {
      map[row.key] = row.value
    }
    return map
  }

  public deleteCustomOverride(key: string): void {
    this.db.query("DELETE FROM custom_overrides WHERE key = ?").run(key)
  }

  // -------------------------------------------------------------------------
  // High-Level CoW Snapshot DAG & Branch Facade
  // -------------------------------------------------------------------------

  private get branchManager(): BranchManager {
    return new BranchManager(this)
  }

  public commitChapterSnapshot(input: CommitChapterInput): TimelineNode {
    return this.branchManager.commitChapterSnapshot(input)
  }

  public appendFloor(branchId: string, input: AppendFloorInput): TimelineNode {
    return this.branchManager.appendFloor(branchId, input)
  }

  public commitVariableCheckpoint(
    branchId: string,
    input: CommitVariableCheckpointInput,
  ): TimelineNode {
    return this.branchManager.commitVariableCheckpoint(branchId, input)
  }

  public addSwipe(nodeId: string, input: AddSwipeInput): TimelineNode {
    return this.branchManager.addSwipe(nodeId, input)
  }

  public switchSwipe(nodeId: string, swipeIndex: number): TimelineNode {
    return this.branchManager.switchSwipe(nodeId, swipeIndex)
  }

  public editNodeContent(
    nodeId: string,
    content: string,
    options?: EditNodeOptions,
  ): TimelineNode {
    return this.branchManager.editNodeContent(nodeId, content, options)
  }

  public rollbackBranch(
    branchId: string,
    targetSnapshotId: string,
    options?: RollbackOptions,
  ): TimelineNode {
    return this.branchManager.rollbackBranch(branchId, targetSnapshotId, options)
  }

  public forkBranch(
    fromSnapshotId: string,
    branchName: string,
    options?: ForkBranchOptions,
  ): BranchRecord {
    return this.branchManager.forkBranch(fromSnapshotId, branchName, options)
  }

  public extractFloorRange(
    branchId: string,
    fromFloor: number,
    toFloor: number,
  ): ExtractedFloorRange {
    return this.branchManager.extractFloorRange(branchId, fromFloor, toFloor)
  }

  public mergeVariablesToMain(
    branchId: string,
    strategy: MergeStrategy = "three-way",
    options?: MergeOptions,
  ): MergeResult {
    return this.branchManager.mergeVariablesToMain(branchId, strategy, options)
  }

  // -------------------------------------------------------------------------
  // Filesystem Derived Views Sync
  // -------------------------------------------------------------------------

  public getRootSnapshot(branchId: string = MAIN_BRANCH_ID): TimelineNode | null {
    const branch = this.getBranch(branchId) ?? this.getBranchByName(branchId)
    if (branch) {
      const chain = this.getAncestryChain(branch.headSnapshotId)
      if (chain.length > 0) return chain[0]
    }
    const row = this.db
      .query<SnapshotRow, []>("SELECT * FROM snapshots ORDER BY sequence ASC, created_at ASC LIMIT 1")
      .get()
    return row ? this.mapSnapshotRow(row) : null
  }

  /**
   * Returns a deep copy of the earliest recorded variable state on `branchId`
   * (typically the root `init` snapshot before any chapters or RP floors mutated it).
   */
  public getEarliestVariables(branchId: string = MAIN_BRANCH_ID): VariableTree {
    const root = this.getRootSnapshot(branchId)
    if (root) return deepClone(root.variables)
    return deepClone(this.getBranchHead(branchId).variables)
  }

  /**
   * Exports a clean, self-contained SQLite snapshot via `VACUUM INTO`, folding all
   * committed WAL frames into a single portable database file without `-wal`/`-shm` sidecars.
   */
  public exportSnapshotToFile(destinationPath: string): void {
    mkdirSync(dirname(destinationPath), { recursive: true })
    for (const candidate of [destinationPath, `${destinationPath}-wal`, `${destinationPath}-shm`]) {
      if (existsSync(candidate)) {
        rmSync(candidate, { force: true })
      }
    }
    this.db.query("VACUUM INTO ?").run(destinationPath)
  }

  public syncDerivedViews(): DerivedFilePaths | null {
    if (!this.trackingDir) {
      return null
    }
    const mainBranch = this.resolveBranch(MAIN_BRANCH_ID)
    const mainHead = this.getBranchHead(MAIN_BRANCH_ID)
    const mainSummaries = this.listSummaries(MAIN_BRANCH_ID)

    const nonMainBranches = this.listBranches()
      .filter((b) => b.id !== MAIN_BRANCH_ID)
      .map((branch) => ({
        branch,
        headVariables: this.getBranchHead(branch.id).variables,
      }))

    return syncDerivedFiles({
      trackingDir: this.trackingDir,
      mainBranch,
      mainVariables: mainHead.variables,
      mainSummaries,
      nonMainBranches,
    })
  }

  public close(): void {
    if (!this.closed) {
      this.db.close()
      this.closed = true
    }
  }
}
