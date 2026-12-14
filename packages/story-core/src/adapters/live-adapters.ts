/**
 * @opentrope/story-core — Live Integration Adapters
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Binds `@opentrope/story-core`'s bridge contracts directly to the real
 * `@opentrope/story-state` and `@opentrope/tavern-compat` workspace packages.
 */

import path from "node:path"
import {
  BranchManager,
  SummaryEngine,
  resolveXbGetVar,
  serializeForWorldInfoScan,
  settleTurn as settleStateTurn,
  type JsonObject,
  type MergeStrategy,
  type StoryStateStore,
  type XbGetVarProjectMap,
} from "@opentrope/story-state"
import {
  decodeCardFromJson as decodeTavernCardJson,
  decodeCardFromPng as decodeTavernCardPng,
  evaluateMacros as evaluateTavernMacros,
  extractSamplingParams as extractTavernSamplingParams,
  parsePreset as parseTavernPreset,
  renderEjsTemplate,
  runRegexScripts as runTavernRegexScripts,
  scanWorldInfo as scanTavernWorldInfo,
  type CharacterBookEntry,
  type ChatCompletionPreset,
  type RegexPlacement,
  type RegexScript,
} from "@opentrope/tavern-compat"
import type {
  CharacterCardV3Document,
  FloorNodeRecord,
  LorebookEntryRecord,
  PresetRegexScript,
  PresetSamplingParams,
  StoryStateBridge,
  TavernCompatBridge,
  TavernPresetDocument,
  VariableTree,
} from "../types.ts"

function mapMergeStrategy(
  strategy: "prefer_branch" | "prefer_main" | "three_way" | "manual",
): MergeStrategy {
  switch (strategy) {
    case "prefer_branch":
      return "prefer-branch"
    case "prefer_main":
      return "prefer-main"
    case "manual":
      return "abort-on-conflict"
    case "three_way":
    default:
      return "three-way"
  }
}

/**
 * Creates a live `StoryStateBridge` backed by a real `@opentrope/story-state` SQLite store.
 */
export function createStoryStateBridge(
  store: StoryStateStore,
  options?: {
    writingStyle?: string
    customXbOverrides?: Record<string, string>
    projectRoot?: string
    projectXbMappings?: XbGetVarProjectMap
  },
): StoryStateBridge {
  const branches = new BranchManager(store)
  const summaries = new SummaryEngine(store)
  const effectiveProjectRoot =
    options?.projectRoot ?? (store.trackingDir ? path.dirname(store.trackingDir) : undefined)

  return {
    async getLatestVariables(branchId = "main"): Promise<VariableTree> {
      const head = store.getBranchHead(branchId)
      return structuredClone(head.variables) as VariableTree
    },

    async getWorldInfoPreScanText(branchId = "main"): Promise<{ text: string; shouldScan: true }> {
      const head = store.getBranchHead(branchId)
      const projected = serializeForWorldInfoScan(head)
      return { text: projected.text, shouldScan: true }
    },

    async recallSummaries(
      branchId: string,
      opts?: { maxTokens?: number },
    ): Promise<string> {
      const recalled = summaries.recallSummaries(branchId, {
        maxTokens: opts?.maxTokens ?? 1500,
      })
      return recalled.formattedText
    },

    async resolveXbGetVar(key: string, branchId = "main"): Promise<string> {
      const head = store.getBranchHead(branchId)
      return (
        resolveXbGetVar(key, {
          variables: head.variables,
          store,
          summaryEngine: summaries,
          branchId,
          writingStyle: options?.writingStyle,
          customOverrides: options?.customXbOverrides,
          projectRoot: effectiveProjectRoot,
          projectMappings: options?.projectXbMappings,
        }) ?? ""
      )
    },

    async commitChapterSnapshot(input): Promise<{ snapshotId: string }> {
      const node = branches.commitChapterSnapshot({
        branchId: "main",
        chapterNumber: input.chapterNumber,
        title: input.chapterTitle,
        content: input.prose,
        variables: input.variables as JsonObject | undefined,
        metadata: { filePath: input.filePath },
      })
      if (input.summary?.trim()) {
        summaries.recordChapterSummary({
          branchId: "main",
          volumeNumber: node.volumeNumber ?? 1,
          chapterNumber: input.chapterNumber,
          title: input.chapterTitle,
          content: input.summary,
          sourceSnapshotIds: [node.id],
        })
      }
      return { snapshotId: node.id }
    },

    async forkBranch(fromSnapshotId: string, branchName: string): Promise<{ branchId: string }> {
      const branch = branches.forkBranch(fromSnapshotId, branchName, { mode: "tavern" })
      return { branchId: branch.id }
    },

    async appendFloor(branchId, input): Promise<FloorNodeRecord> {
      const node = branches.appendFloor(branchId, {
        role: input.role,
        content: input.content,
        title: input.speaker,
        variables: input.variables as JsonObject | undefined,
        metadata: { speaker: input.speaker },
      })

      // Attach any additional swipes beyond index 0 (preserving SillyTavern swipe history)
      if (input.swipes && input.swipes.length > 1) {
        for (let i = 1; i < input.swipes.length; i += 1) {
          branches.addSwipe(node.id, {
            content: input.swipes[i],
            activate: false,
          })
        }
        const targetIdx =
          typeof input.activeSwipeIndex === "number" &&
          input.activeSwipeIndex >= 0 &&
          input.activeSwipeIndex < input.swipes.length
            ? input.activeSwipeIndex
            : 0
        if (targetIdx !== 0) {
          branches.switchSwipe(node.id, targetIdx)
        }
      }

      return {
        id: node.id,
        branchId: node.branchId,
        floorIndex: node.sequence,
        role: input.role,
        speaker: input.speaker,
        content: input.content,
        swipes: input.swipes ?? [input.content],
        activeSwipeIndex: input.activeSwipeIndex ?? 0,
        variables: node.variables as VariableTree,
        timestamp: node.createdAt,
      }
    },

    async extractFloorRange(
      branchId: string,
      fromFloor: number,
      toFloor: number,
    ): Promise<FloorNodeRecord[]> {
      const branch = store.resolveBranch(branchId)
      const timeline = store.getBranchTimeline(branch.id, { includeInheritedAncestors: false })
      const matching = timeline.filter(
        (n) => n.kind === "floor" && n.sequence >= fromFloor && n.sequence <= toFloor,
      )
      return matching.map((n) => {
        const activeSwipe = n.swipes[n.activeSwipeIndex] ?? n.swipes[0]
        const metaSpeaker =
          typeof n.metadata?.speaker === "string"
            ? n.metadata.speaker
            : (n.title ?? (n.role === "user" ? "User" : "Narrator"))
        const role: FloorNodeRecord["role"] =
          n.role === "user" ? "user" : n.role === "system" ? "system" : "assistant"
        return {
          id: n.id,
          branchId: n.branchId,
          floorIndex: n.sequence,
          role,
          speaker: metaSpeaker,
          content: activeSwipe?.content ?? "",
          swipes: n.swipes.map((s) => s.content),
          activeSwipeIndex: n.activeSwipeIndex,
          variables: n.variables as VariableTree,
          timestamp: n.createdAt,
        }
      })
    },

    async mergeVariablesToMain(branchId, strategy) {
      const res = branches.mergeVariablesToMain(branchId, mapMergeStrategy(strategy))
      return {
        branchId,
        targetBranch: "main",
        mergedPaths: res.appliedPatches.map((p) => p.path),
        conflicts: res.conflicts.map((c) => ({
          path: c.path,
          mainValue: c.mainValue,
          branchValue: c.branchValue,
          resolution: c.resolution,
        })),
        newSnapshotId: res.newMainSnapshotId ?? res.mainHeadBeforeId,
      }
    },

    async settleTurn(input) {
      const settlementMode = input.mode === "tavern" ? "tavern" : "write"
      const res = await settleStateTurn(
        {
          mode: settlementMode,
          branchId: input.branchId,
          rawText: input.rawOutput,
          cleanedText: input.cleanedProse,
          chapterNumber: input.chapterNumber,
          commitToStore: false,
          logisticsExecutor: input.logisticsComplete
            ? async (promptObj) =>
                input.logisticsComplete!(`${promptObj.systemPrompt}\n\n${promptObj.userPrompt}`)
            : undefined,
        },
        { store, branches, summaries },
      )

      const head = store.getBranchHead(input.branchId)
      let updatedSnapshotId: string | undefined = head.id
      if (res.appliedPatches.length > 0) {
        const activeSwipe = head.swipes[head.activeSwipeIndex] ?? head.swipes[0]
        const updated = branches.editNodeContent(head.id, activeSwipe?.content ?? input.cleanedProse, {
          variables: res.variables,
          rawOutput: input.rawOutput,
        })
        updatedSnapshotId = updated.id
      }

      let summaryUpdated = false
      const summaryPayload = res.logisticsPayload?.summary
      if (summaryPayload && summaryPayload.text.trim().length > 0) {
        if (settlementMode === "write") {
          summaries.recordChapterSummary({
            branchId: input.branchId,
            volumeNumber: head.volumeNumber ?? 1,
            chapterNumber: input.chapterNumber ?? head.chapterNumber ?? head.sequence,
            title: summaryPayload.title ?? head.title ?? `第${input.chapterNumber ?? head.sequence}章`,
            content: summaryPayload.text,
            keyFacts: summaryPayload.keyFacts,
            sourceSnapshotIds: [updatedSnapshotId],
          })
        } else {
          summaries.recordFloorMicroSummary({
            branchId: input.branchId,
            fromFloor: head.sequence,
            toFloor: head.sequence,
            title: summaryPayload.title ?? `楼层 #${head.sequence}`,
            content: summaryPayload.text,
            keyFacts: summaryPayload.keyFacts,
            sourceSnapshotIds: [updatedSnapshotId],
          })
        }
        summaryUpdated = true
      }

      const mappedTrack: "inline" | "logistics" | "noop" =
        res.track === "inline"
          ? "inline"
          : res.track === "logistics"
            ? "logistics"
            : "noop"

      return {
        track: mappedTrack,
        appliedPatches: res.appliedPatches.length,
        summaryUpdated,
        newSnapshotId: updatedSnapshotId,
        warnings: res.warnings,
      }
    },
  }
}

/**
 * Creates a live `TavernCompatBridge` backed by `@opentrope/tavern-compat`.
 */
export function createTavernCompatBridge(): TavernCompatBridge {
  return {
    parsePreset(raw: unknown): TavernPresetDocument {
      const parsed = parseTavernPreset(raw as string | Record<string, unknown>)
      return parsed as unknown as TavernPresetDocument
    },

    extractSamplingParams(preset: TavernPresetDocument): PresetSamplingParams {
      const params = extractTavernSamplingParams(preset as unknown as ChatCompletionPreset)
      return {
        temperature: params.temperature,
        top_p: params.top_p,
        top_k: params.top_k,
        min_p: params.min_p,
        frequency_penalty: params.frequency_penalty,
        presence_penalty: params.presence_penalty,
        repetition_penalty: params.repetition_penalty,
        max_tokens: params.openai_max_tokens,
        squash_system_messages: params.squash_system_messages,
        function_calling: params.function_calling,
      }
    },

    async scanWorldInfo(entries, input) {
      const converted: CharacterBookEntry[] = entries.map((e, idx) => ({
        id: typeof e.id === "number" ? e.id : idx + 1,
        keys: e.keys,
        secondary_keys: e.secondary_keys ?? [],
        comment: e.comment ?? e.name ?? "",
        name: e.name ?? e.comment ?? "",
        content: e.content,
        constant: e.constant ?? false,
        selective: e.selective ?? false,
        insertion_order: e.insertion_order,
        enabled: e.enabled,
        position: typeof e.position === "string" || typeof e.position === "number" ? e.position : "before_char",
        priority: e.priority,
        extensions: {
          ...(e.extensions ?? {}),
          ...(e.selectiveLogic !== undefined ? { selectiveLogic: e.selectiveLogic } : {}),
          ...(e.depth !== undefined ? { depth: e.depth } : {}),
        },
      }))

      const result = scanTavernWorldInfo(converted, {
        messages: input.recentMessages,
        virtualScanTexts: input.virtualScanTexts,
        tokenBudget: input.tokenBudget,
        scanDepth: input.scanDepth,
        recursiveScanning: input.recursive ?? true,
      })

      const renderEntry = async (e: CharacterBookEntry): Promise<LorebookEntryRecord> => {
        let content = e.content
        if (content.includes("<%")) {
          const rendered = await renderEjsTemplate(content, {
            initialVars: input.variables,
            char: input.charName,
            user: input.userName,
            timeoutMs: 300,
          })
          if (rendered.ok) {
            content = rendered.output
          }
        }
        return {
          id: e.id,
          uid: e.id,
          keys: e.keys,
          secondary_keys: e.secondary_keys,
          comment: e.comment,
          name: e.name,
          content,
          constant: e.constant,
          selective: e.selective,
          insertion_order: e.insertion_order,
          enabled: e.enabled !== false,
          position: e.position,
          priority: e.priority,
          extensions: e.extensions,
        }
      }

      const [beforeChar, afterChar, atDepth] = await Promise.all([
        Promise.all(result.beforeChar.map((a) => renderEntry(a.entry))),
        Promise.all(result.afterChar.map((a) => renderEntry(a.entry))),
        Promise.all(
          result.atDepth.map(async (a) => ({
            entry: await renderEntry(a.entry),
            depth: a.depth,
            role: a.role,
          })),
        ),
      ])

      return {
        beforeChar,
        afterChar,
        atDepth,
        activatedIds: result.activated.map((a, idx) => a.entry.id ?? idx),
      }
    },

    applyRegexScripts(
      text: string,
      scripts: PresetRegexScript[],
      options: { placement: number; isMarkdown?: boolean; isPrompt?: boolean; depth?: number },
    ): string {
      return runTavernRegexScripts(text, scripts as unknown as RegexScript[], {
        placement: options.placement as RegexPlacement,
        isMarkdown: options.isMarkdown,
        isPrompt: options.isPrompt,
        depth: options.depth,
      })
    },

    evaluateMacros(text, context): string {
      const res = evaluateTavernMacros(text, {
        char: context.charName,
        user: context.userName,
        lastMessage: context.lastMessage,
        lastUserMessage: context.lastUserMessage,
        variables: {
          getVar: (path, defaultVal) => context.getVar?.(path) ?? defaultVal,
          getMessageVar: (path, defaultVal) => context.getMessageVar?.(path) ?? defaultVal,
          getXbVar: (key) => context.getXbVar?.(key),
        },
      })
      return res.text
    },

    decodeCardFromPng(buf: Uint8Array): CharacterCardV3Document {
      const decoded = decodeTavernCardPng(buf)
      return decoded.card as unknown as CharacterCardV3Document
    },

    decodeCardFromJson(raw: unknown): CharacterCardV3Document {
      const card = decodeTavernCardJson(raw as string | Record<string, unknown>)
      return card as unknown as CharacterCardV3Document
    },
  }
}
