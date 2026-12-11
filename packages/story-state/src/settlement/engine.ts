/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Adaptive Dual-Track Settlement Engine:
 * - Track A (inline): Zero-latency RFC 6902 / MVU commit in `tavern` mode when inline tags exist.
 * - Track B (logistics): Deterministic Logistics Model extraction in `write` mode (protecting
 *   3000-word prose quality) or when no valid inline patch / only legacy status blocks exist.
 */

import { BranchManager } from "../branches/dag.ts"
import { MAIN_BRANCH_ID, type StoryStateStore } from "../store/story-state-store.ts"
import { SummaryEngine } from "../summary/engine.ts"
import type {
  JsonObject,
  JsonPatchOperation,
  LogisticsModelExecutor,
  LogisticsSettlementPayload,
  LogisticsSettlementPrompt,
  MessageRole,
  PlotSummaryRecord,
  SettlementMode,
  SettlementTrack,
  TimelineNode,
  VariableTree,
} from "../types.ts"
import { deepClone } from "../variables/clone.ts"
import { extractInlinePatches } from "../variables/extractor.ts"
import { applyJsonPatch, tryApplyJsonPatch } from "../variables/patch.ts"
import {
  buildLogisticsSettlementPrompt,
  parseLogisticsSettlementResponse,
} from "./prompts.ts"

export interface SettleTurnInput {
  mode: SettlementMode
  branchId?: string
  rawText: string
  /** Optional pre-cleaned prose (if caller already ran preset/card regex cleaning). */
  cleanedText?: string
  /** Current variable tree. Automatically loaded from `store` branch head when omitted. */
  currentVariables?: VariableTree
  /** Role used if committing a floor in `tavern` mode. Defaults to `"assistant"`. */
  role?: MessageRole
  chapterNumber?: number
  volumeNumber?: number
  sceneTitle?: string
  /** Optional Logistics Model execution callback. When omitted on Track B, returns `logistics-pending`. */
  logisticsExecutor?: LogisticsModelExecutor
  /** Force Track B (Logistics Model) even in `tavern` mode with inline tags. */
  forceLogistics?: boolean
  /** Persist snapshot & summary to store when `store` is available. Defaults to true if `store` is supplied. */
  commitToStore?: boolean
  /** Optional floor range if recording a `floor_micro` summary during `tavern` Track B settlement. */
  microSummaryFloorRange?: { fromFloor: number; toFloor: number }
  extraInstructions?: string
  metadata?: JsonObject
}

export interface SettlementResult {
  track: SettlementTrack
  mode: SettlementMode
  branchId: string
  variables: VariableTree
  appliedPatches: JsonPatchOperation[]
  strippedText: string
  hasLegacyStatusBlock: boolean
  legacyStatusBlocks: string[]
  prompt?: LogisticsSettlementPrompt
  logisticsPayload?: LogisticsSettlementPayload
  snapshot?: TimelineNode
  summaryRecord?: PlotSummaryRecord
  inlineFallbackError?: string
  warnings: string[]
}

export interface StoreBinding {
  store?: StoryStateStore
  branches?: BranchManager
  summaries?: SummaryEngine
}

function resolveCommitVariables(
  baseVariables: VariableTree,
  payload: LogisticsSettlementPayload,
): { variables: VariableTree; patches: JsonPatchOperation[] } {
  const patches: JsonPatchOperation[] = [...payload.patches]

  // Synchronize nextCommitments if returned separately and not already patched
  if (
    payload.nextCommitments &&
    payload.nextCommitments.length > 0 &&
    !patches.some((p) => p.path === "/next_chapter_commitments") &&
    Object.prototype.hasOwnProperty.call(baseVariables, "next_chapter_commitments")
  ) {
    patches.push({
      op: "replace",
      path: "/next_chapter_commitments",
      value: payload.nextCommitments,
    })
  }

  const nextVariables = patches.length > 0 ? applyJsonPatch(baseVariables, patches) : deepClone(baseVariables)
  return { variables: nextVariables, patches }
}

function persistSettlementToStore(
  binding: StoreBinding,
  params: {
    mode: SettlementMode
    branchId: string
    strippedText: string
    rawText: string
    role: MessageRole
    chapterNumber?: number
    volumeNumber?: number
    sceneTitle?: string
    appliedPatches: JsonPatchOperation[]
    variables: VariableTree
    summary?: LogisticsSettlementPayload["summary"]
    microSummaryFloorRange?: { fromFloor: number; toFloor: number }
    metadata?: JsonObject
  },
): { snapshot?: TimelineNode; summaryRecord?: PlotSummaryRecord } {
  if (!binding.store) {
    return {}
  }
  const branches = binding.branches ?? new BranchManager(binding.store)
  const summaries = binding.summaries ?? new SummaryEngine(binding.store)

  let snapshot: TimelineNode
  if (params.mode === "write") {
    snapshot = branches.commitChapterSnapshot({
      branchId: params.branchId,
      chapterNumber: params.chapterNumber ?? 1,
      volumeNumber: params.volumeNumber ?? 1,
      title: params.sceneTitle,
      content: params.strippedText,
      rawOutput: params.rawText,
      variables: params.variables,
      metadata: params.metadata,
    })
  } else {
    snapshot = branches.appendFloor(params.branchId, {
      role: params.role,
      content: params.strippedText,
      rawOutput: params.rawText,
      title: params.sceneTitle,
      variables: params.variables,
      metadata: params.metadata,
    })
  }

  let summaryRecord: PlotSummaryRecord | undefined
  if (params.summary && params.summary.text.trim().length > 0) {
    if (params.mode === "write") {
      summaryRecord = summaries.recordChapterSummary({
        branchId: params.branchId,
        volumeNumber: params.volumeNumber ?? snapshot.volumeNumber ?? 1,
        chapterNumber: params.chapterNumber ?? snapshot.chapterNumber ?? snapshot.sequence,
        title: params.summary.title ?? params.sceneTitle ?? snapshot.title ?? `第${snapshot.sequence}章`,
        content: params.summary.text,
        keyFacts: params.summary.keyFacts,
        sourceSnapshotIds: [snapshot.id],
      })
    } else {
      const fromFloor = params.microSummaryFloorRange?.fromFloor ?? snapshot.sequence
      const toFloor = params.microSummaryFloorRange?.toFloor ?? snapshot.sequence
      summaryRecord = summaries.recordFloorMicroSummary({
        branchId: params.branchId,
        fromFloor,
        toFloor,
        title: params.summary.title ?? params.sceneTitle ?? `楼层 #${fromFloor}–#${toFloor}`,
        content: params.summary.text,
        keyFacts: params.summary.keyFacts,
        sourceSnapshotIds: [snapshot.id],
        volumeNumber: params.volumeNumber ?? snapshot.volumeNumber,
        chapterNumber: params.chapterNumber ?? snapshot.chapterNumber,
      })
    }
  }

  return { snapshot, summaryRecord }
}

/**
 * Executes adaptive dual-track settlement for a single `tavern` turn or `write` chapter.
 */
export async function settleTurn(
  input: SettleTurnInput,
  binding: StoreBinding = {},
): Promise<SettlementResult> {
  const branchId = input.branchId ?? MAIN_BRANCH_ID
  const shouldCommit = input.commitToStore ?? binding.store !== undefined
  const role: MessageRole = input.role ?? "assistant"

  const currentVariables: VariableTree = input.currentVariables
    ? deepClone(input.currentVariables)
    : binding.store
      ? binding.store.getBranchHead(branchId).variables
      : {}

  const extracted = extractInlinePatches(input.rawText, {
    currentTree: currentVariables,
    stripLegacyStatusBlocks: true,
  })
  const proseText = input.cleanedText ?? extracted.strippedText
  const warnings = [...extracted.parseWarnings]

  // Track A: Zero-latency inline patch commit in tavern mode
  let inlineFallbackError: string | undefined
  if (input.mode === "tavern" && !input.forceLogistics && extracted.patches.length > 0) {
    const attempt = tryApplyJsonPatch(currentVariables, extracted.patches)
    if (attempt.ok) {
      const persisted = shouldCommit
        ? persistSettlementToStore(binding, {
            mode: "tavern",
            branchId,
            strippedText: proseText,
            rawText: input.rawText,
            role,
            chapterNumber: input.chapterNumber,
            volumeNumber: input.volumeNumber,
            sceneTitle: input.sceneTitle,
            appliedPatches: extracted.patches,
            variables: attempt.document,
            metadata: { settlementTrack: "inline", ...(input.metadata ?? {}) },
          })
        : {}

      return {
        track: "inline",
        mode: input.mode,
        branchId,
        variables: attempt.document,
        appliedPatches: extracted.patches,
        strippedText: proseText,
        hasLegacyStatusBlock: extracted.hasLegacyStatusBlock,
        legacyStatusBlocks: extracted.legacyStatusBlocks,
        snapshot: persisted.snapshot,
        warnings,
      }
    }
    inlineFallbackError = attempt.error.message
    warnings.push(`Inline patch application failed; falling back to Logistics track: ${inlineFallbackError}`)
  }

  // Track B: Deterministic Logistics Model extraction
  const prompt = buildLogisticsSettlementPrompt({
    mode: input.mode,
    currentVariables,
    proseText,
    legacyStatusBlocks: extracted.legacyStatusBlocks,
    chapterNumber: input.chapterNumber,
    volumeNumber: input.volumeNumber,
    sceneTitle: input.sceneTitle,
    extraInstructions: input.extraInstructions,
  })

  if (!input.logisticsExecutor) {
    return {
      track: "logistics-pending",
      mode: input.mode,
      branchId,
      variables: currentVariables,
      appliedPatches: [],
      strippedText: proseText,
      hasLegacyStatusBlock: extracted.hasLegacyStatusBlock,
      legacyStatusBlocks: extracted.legacyStatusBlocks,
      prompt,
      inlineFallbackError,
      warnings,
    }
  }

  const rawLogisticsResponse = await input.logisticsExecutor(prompt)
  const payload = parseLogisticsSettlementResponse(rawLogisticsResponse)
  const { variables, patches } = resolveCommitVariables(currentVariables, payload)

  const persisted = shouldCommit
    ? persistSettlementToStore(binding, {
        mode: input.mode,
        branchId,
        strippedText: proseText,
        rawText: input.rawText,
        role,
        chapterNumber: input.chapterNumber,
        volumeNumber: input.volumeNumber,
        sceneTitle: input.sceneTitle,
        appliedPatches: patches,
        variables,
        summary: payload.summary,
        microSummaryFloorRange: input.microSummaryFloorRange,
        metadata: { settlementTrack: "logistics", ...(input.metadata ?? {}) },
      })
    : {}

  return {
    track: "logistics",
    mode: input.mode,
    branchId,
    variables,
    appliedPatches: patches,
    strippedText: proseText,
    hasLegacyStatusBlock: extracted.hasLegacyStatusBlock,
    legacyStatusBlocks: extracted.legacyStatusBlocks,
    prompt,
    logisticsPayload: payload,
    snapshot: persisted.snapshot,
    summaryRecord: persisted.summaryRecord,
    inlineFallbackError,
    warnings,
  }
}

/**
 * Completes a previously returned `logistics-pending` settlement once the caller receives
 * the response from the Logistics Model slot.
 */
export function completeLogisticsSettlement(
  pending: SettlementResult,
  rawLogisticsResponse: string,
  options?: {
    binding?: StoreBinding
    commitToStore?: boolean
    rawText?: string
    role?: MessageRole
    chapterNumber?: number
    volumeNumber?: number
    sceneTitle?: string
    microSummaryFloorRange?: { fromFloor: number; toFloor: number }
    metadata?: JsonObject
  },
): SettlementResult {
  if (pending.track !== "logistics-pending") {
    throw new Error(`Expected a "logistics-pending" settlement result, received "${pending.track}"`)
  }
  const payload = parseLogisticsSettlementResponse(rawLogisticsResponse)
  const { variables, patches } = resolveCommitVariables(pending.variables, payload)
  const binding = options?.binding ?? {}
  const shouldCommit = options?.commitToStore ?? binding.store !== undefined

  const persisted = shouldCommit
    ? persistSettlementToStore(binding, {
        mode: pending.mode,
        branchId: pending.branchId,
        strippedText: pending.strippedText,
        rawText: options?.rawText ?? pending.strippedText,
        role: options?.role ?? "assistant",
        chapterNumber: options?.chapterNumber ?? pending.prompt?.chapterNumber,
        volumeNumber: options?.volumeNumber ?? pending.prompt?.volumeNumber,
        sceneTitle: options?.sceneTitle ?? pending.prompt?.sceneTitle,
        appliedPatches: patches,
        variables,
        summary: payload.summary,
        microSummaryFloorRange: options?.microSummaryFloorRange,
        metadata: { settlementTrack: "logistics", ...(options?.metadata ?? {}) },
      })
    : {}

  return {
    ...pending,
    track: "logistics",
    variables,
    appliedPatches: patches,
    logisticsPayload: payload,
    snapshot: persisted.snapshot,
    summaryRecord: persisted.summaryRecord,
  }
}

export class DualTrackSettler {
  private readonly binding: StoreBinding

  constructor(store?: StoryStateStore, branches?: BranchManager, summaries?: SummaryEngine) {
    this.binding = {
      store,
      branches: branches ?? (store ? new BranchManager(store) : undefined),
      summaries: summaries ?? (store ? new SummaryEngine(store) : undefined),
    }
  }

  public settleTurn(input: SettleTurnInput): Promise<SettlementResult> {
    return settleTurn(input, this.binding)
  }

  public completeLogisticsSettlement(
    pending: SettlementResult,
    rawLogisticsResponse: string,
    options?: Omit<Parameters<typeof completeLogisticsSettlement>[2], "binding">,
  ): SettlementResult {
    return completeLogisticsSettlement(pending, rawLogisticsResponse, {
      ...options,
      binding: this.binding,
    })
  }
}
