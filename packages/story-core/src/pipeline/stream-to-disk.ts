/**
 * @opentrope/story-core — `Stream-to-Disk` Creative Execution Pipeline
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Completely decouples creative generation turns (`narrative-writer` drafting
 * chapters or `tavern` RP floor generation) from host JSON `write/edit` tool calls:
 *   1. Prepares full context upfront (chapter outline, style anchor, WorldInfo,
 *      state variables, hierarchical summaries, bound model Preset + Dual-Mode Overlay).
 *   2. Unmounts ALL host file tools (`hostTools: []`), granting the bound Preset
 *      100% control over `messages`, high `temperature`, `squash_system_messages`,
 *      trailing `assistant` prefills, and preset-own `presetTools`.
 *   3. Streams literary prose from the model adapter with live chunk callbacks.
 *   4. Runs stacked Preset + Card regex cleaning & strips `<thinking>` / legacy
 *      `===【...】===` status blocks from novel prose.
 *   5. Deterministically & atomically writes `正文/第XXX章_章名.md` (write mode)
 *      or appends a CoW branch floor node (tavern mode).
 *   6. Invokes `@opentrope/story-state` dual-track settlement (Logistics model in
 *      `write` mode or inline `<UpdateVariable>` zero-latency in `tavern` mode).
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type {
  CharacterCardV3Document,
  ChatMessage,
  FloorNodeRecord,
  HostToolSpec,
  LlmGenerationRequest,
  LlmStreamAdapter,
  LorebookEntryRecord,
  PresetOverlayConfig,
  PresetRegexScript,
  SettlementResult,
  StoryMode,
  StoryStateBridge,
  SubagentName,
  TavernCompatBridge,
} from "../types.ts"
import { ScopedPromptAssembler, type AssembledTurnContext } from "../assembly/prompt-assembler.ts"
import { StackedProseCleaner, type ProseCleaningResult } from "./prose-cleaner.ts"

export interface StreamToDiskChapterRequest {
  bookRoot: string
  chapterNumber: number
  chapterTitle: string
  providerId: string
  modelId: string
  branchId?: string
  outlinePath?: string
  outlineText?: string
  styleGuidePath?: string
  styleGuideText?: string
  additionalInstructions?: string
  chatHistory?: ChatMessage[]
  characterCard?: CharacterCardV3Document | null
  protagonistCard?: CharacterCardV3Document | null
  lorebookEntries?: LorebookEntryRecord[]
  overlayOverride?: PresetOverlayConfig
  presetTools?: HostToolSpec[]
  subagentName?: SubagentName
  onChunk?: (delta: string, accumulated: string) => void
  logisticsComplete?: (prompt: string) => Promise<string>
}

export interface StreamToDiskChapterResult {
  chapterNumber: number
  chapterTitle: string
  outputPath: string
  rawOutput: string
  cleanedProse: string
  charCount: number
  cleaning: ProseCleaningResult
  assembly: AssembledTurnContext
  dispatchedRequest: LlmGenerationRequest
  snapshotId?: string
  settlement?: SettlementResult
}

export interface StreamToDiskTavernTurnRequest {
  branchId: string
  providerId: string
  modelId: string
  userInput: string
  speakerName?: string
  chatHistory?: ChatMessage[]
  characterCard?: CharacterCardV3Document | null
  protagonistCard?: CharacterCardV3Document | null
  lorebookEntries?: LorebookEntryRecord[]
  overlayOverride?: PresetOverlayConfig
  presetTools?: HostToolSpec[]
  onChunk?: (delta: string, accumulated: string) => void
  logisticsComplete?: (prompt: string) => Promise<string>
}

export interface StreamToDiskTavernTurnResult {
  branchId: string
  rawOutput: string
  cleanedProse: string
  cleaning: ProseCleaningResult
  assembly: AssembledTurnContext
  dispatchedRequest: LlmGenerationRequest
  floorNode?: FloorNodeRecord
  settlement?: SettlementResult
}

export function padChapterNumber(chapterNumber: number): string {
  return String(Math.max(1, Math.floor(chapterNumber))).padStart(3, "0")
}

export function sanitizeFileSegment(title: string): string {
  return title
    .trim()
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
}

export function buildChapterFilePath(
  bookRoot: string,
  chapterNumber: number,
  chapterTitle: string,
): string {
  const padded = padChapterNumber(chapterNumber)
  const cleanTitle = sanitizeFileSegment(chapterTitle)
  const fileName = cleanTitle ? `第${padded}章_${cleanTitle}.md` : `第${padded}章.md`
  return path.join(bookRoot, "正文", fileName)
}

export function ensureChapterHeading(
  prose: string,
  chapterNumber: number,
  chapterTitle: string,
): string {
  const trimmed = prose.trim()
  const expectedHeading = chapterTitle.trim()
    ? `## 第${chapterNumber}章 ${chapterTitle.trim()}`
    : `## 第${chapterNumber}章`

  if (/^#{1,3}\s*第\s*\d+\s*章/.test(trimmed)) {
    return `${trimmed}\n`
  }
  return `${expectedHeading}\n${trimmed}\n`
}

export function countChineseProseChars(text: string): number {
  const withoutHeading = text.replace(/^#{1,3}\s+.*$/m, "")
  return withoutHeading.replace(/\s+/g, "").length
}

function readOptionalFile(filePath: string | undefined): string {
  if (!filePath || !fs.existsSync(filePath)) return ""
  return fs.readFileSync(filePath, "utf-8").trim()
}

function writeFileAtomically(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath)
  fs.mkdirSync(dir, { recursive: true })
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tempPath, content, "utf-8")
  fs.renameSync(tempPath, targetPath)
}

export class StreamToDiskPipeline {
  private readonly assembler: ScopedPromptAssembler
  private readonly llm: LlmStreamAdapter
  private readonly cleaner: StackedProseCleaner
  private readonly storyState?: StoryStateBridge
  private readonly tavernCompat?: TavernCompatBridge

  constructor(options: {
    assembler: ScopedPromptAssembler
    llm: LlmStreamAdapter
    cleaner?: StackedProseCleaner
    storyState?: StoryStateBridge
    tavernCompat?: TavernCompatBridge
  }) {
    this.assembler = options.assembler
    this.llm = options.llm
    this.cleaner = options.cleaner ?? new StackedProseCleaner()
    this.storyState = options.storyState
    this.tavernCompat = options.tavernCompat
  }

  /**
   * Executes a `write` mode chapter drafting turn completely decoupled from
   * host file-mutation tools (`hostTools: []`).
   */
  async executeChapterDraft(
    request: StreamToDiskChapterRequest,
  ): Promise<StreamToDiskChapterResult> {
    const branchId = request.branchId ?? "main"
    const defaultOutlinePath = path.join(
      request.bookRoot,
      "大纲",
      `细纲_第${padChapterNumber(request.chapterNumber)}章.md`,
    )
    const defaultStylePath = path.join(request.bookRoot, "设定", "文风.md")

    const outlineText =
      request.outlineText ?? readOptionalFile(request.outlinePath ?? defaultOutlinePath)
    const styleGuideText =
      request.styleGuideText ?? readOptionalFile(request.styleGuidePath ?? defaultStylePath)

    const promptSections: string[] = [
      `请创作第${request.chapterNumber}章《${request.chapterTitle}》的完整小说正文。`,
      "直接输出纯净的小说正文内容，不要调用文件写入工具，不要输出解释性元话语或状态栏代码块。",
    ]
    if (styleGuideText) {
      promptSections.push(`【本书文风锚点】\n${styleGuideText}`)
    }
    if (outlineText) {
      promptSections.push(`【本章细纲】\n${outlineText}`)
    }
    if (request.additionalInstructions?.trim()) {
      promptSections.push(`【本轮附加要求】\n${request.additionalInstructions.trim()}`)
    }

    const assembly = await this.assembler.assembleForTurn({
      mode: "write",
      sessionKind: "subagent",
      subagentName: request.subagentName ?? "narrative-writer",
      providerId: request.providerId,
      modelId: request.modelId,
      branchId,
      userPrompt: promptSections.join("\n\n"),
      chatHistory: request.chatHistory,
      characterCard: request.characterCard,
      protagonistCard: request.protagonistCard,
      lorebookEntries: request.lorebookEntries,
      overlayOverride: request.overlayOverride,
    })

    // Critical Stream-to-Disk invariant: hostTools MUST be empty so the bound Preset
    // retains 100% control over messages, high temperature, trailing assistant prefills,
    // and preset-own tool_calls without host JSON write/edit interference.
    const dispatchedRequest: LlmGenerationRequest = {
      providerId: request.providerId,
      modelId: request.modelId,
      messages: assembly.messages,
      sampling: assembly.sampling,
      hostTools: [],
      presetTools: request.presetTools,
      metadata: {
        pipeline: "stream-to-disk",
        mode: "write",
        chapterNumber: request.chapterNumber,
        trailingAssistantPrefill: assembly.trailingAssistantPrefill,
      },
    }

    const rawOutput = await this.consumeStream(dispatchedRequest, request.onChunk)

    const presetRegexScripts: PresetRegexScript[] = assembly.route?.regexScripts ?? []
    const cardRegexScripts: PresetRegexScript[] =
      request.characterCard?.data.extensions?.regex_scripts ?? []

    const cleaning = this.cleaner.clean(rawOutput, {
      mode: "write",
      presetRegexScripts,
      cardRegexScripts,
      stripThinking: true,
      stripInlineVariableTags: true,
      stripLegacyStatusBlocks: true,
      stripFrontendHtml: true,
      normalizeParagraphBreaks: true,
      tavernCompat: this.tavernCompat,
    })

    const finalMarkdown = ensureChapterHeading(
      cleaning.cleanedProse,
      request.chapterNumber,
      request.chapterTitle,
    )
    const outputPath = buildChapterFilePath(
      request.bookRoot,
      request.chapterNumber,
      request.chapterTitle,
    )
    writeFileAtomically(outputPath, finalMarkdown)

    let snapshotId: string | undefined
    let settlement: SettlementResult | undefined

    if (this.storyState) {
      const committed = await this.storyState.commitChapterSnapshot({
        chapterNumber: request.chapterNumber,
        chapterTitle: request.chapterTitle,
        filePath: outputPath,
        prose: finalMarkdown,
      })
      snapshotId = committed.snapshotId

      settlement = await this.storyState.settleTurn({
        mode: "write",
        branchId,
        chapterNumber: request.chapterNumber,
        rawOutput,
        cleanedProse: finalMarkdown,
        legacyStatusBlocks: cleaning.extractedLegacyStatusBlocks,
        logisticsComplete: request.logisticsComplete,
      })
    }

    return {
      chapterNumber: request.chapterNumber,
      chapterTitle: request.chapterTitle,
      outputPath,
      rawOutput,
      cleanedProse: finalMarkdown,
      charCount: countChineseProseChars(finalMarkdown),
      cleaning,
      assembly,
      dispatchedRequest,
      snapshotId,
      settlement,
    }
  }

  /**
   * Executes a `tavern` interactive RP floor generation turn with host tools unmounted,
   * stacked regex cleaning, floor log persistence on the active CoW branch, and
   * dual-track settlement (inline `<UpdateVariable>` zero-latency or Logistics fallback).
   */
  async executeTavernTurn(
    request: StreamToDiskTavernTurnRequest,
  ): Promise<StreamToDiskTavernTurnResult> {
    const mode: StoryMode = "tavern"
    const assembly = await this.assembler.assembleForTurn({
      mode,
      sessionKind: "main",
      providerId: request.providerId,
      modelId: request.modelId,
      branchId: request.branchId,
      userPrompt: request.userInput,
      chatHistory: request.chatHistory,
      characterCard: request.characterCard,
      protagonistCard: request.protagonistCard,
      lorebookEntries: request.lorebookEntries,
      overlayOverride: request.overlayOverride,
    })

    const dispatchedRequest: LlmGenerationRequest = {
      providerId: request.providerId,
      modelId: request.modelId,
      messages: assembly.messages,
      sampling: assembly.sampling,
      hostTools: [],
      presetTools: request.presetTools,
      metadata: {
        pipeline: "stream-to-disk",
        mode: "tavern",
        branchId: request.branchId,
        trailingAssistantPrefill: assembly.trailingAssistantPrefill,
      },
    }

    const rawOutput = await this.consumeStream(dispatchedRequest, request.onChunk)

    const presetRegexScripts: PresetRegexScript[] = assembly.route?.regexScripts ?? []
    const cardRegexScripts: PresetRegexScript[] =
      request.characterCard?.data.extensions?.regex_scripts ?? []

    const cleaning = this.cleaner.clean(rawOutput, {
      mode: "tavern",
      presetRegexScripts,
      cardRegexScripts,
      stripThinking: true,
      stripInlineVariableTags: true,
      stripLegacyStatusBlocks: false,
      stripFrontendHtml: false,
      normalizeParagraphBreaks: false,
      tavernCompat: this.tavernCompat,
    })

    let floorNode: FloorNodeRecord | undefined
    let settlement: SettlementResult | undefined

    if (this.storyState) {
      floorNode = await this.storyState.appendFloor(request.branchId, {
        role: "assistant",
        speaker: request.speakerName ?? request.characterCard?.data.name ?? "Narrator",
        content: cleaning.cleanedProse,
        swipes: [cleaning.cleanedProse],
        activeSwipeIndex: 0,
      })

      settlement = await this.storyState.settleTurn({
        mode: "tavern",
        branchId: request.branchId,
        rawOutput,
        cleanedProse: cleaning.cleanedProse,
        legacyStatusBlocks: cleaning.extractedLegacyStatusBlocks,
        logisticsComplete: request.logisticsComplete,
      })
    }

    return {
      branchId: request.branchId,
      rawOutput,
      cleanedProse: cleaning.cleanedProse,
      cleaning,
      assembly,
      dispatchedRequest,
      floorNode,
      settlement,
    }
  }

  private async consumeStream(
    request: LlmGenerationRequest,
    onChunk?: (delta: string, accumulated: string) => void,
  ): Promise<string> {
    let accumulated = ""
    for await (const chunk of this.llm.stream(request)) {
      if (chunk.delta) {
        accumulated += chunk.delta
        onChunk?.(chunk.delta, accumulated)
      }
    }
    return accumulated
  }
}
