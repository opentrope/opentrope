/**
 * @opentrope/story-core — `tavern` Mode Controller
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Manages Copy-on-Write branch-forked RP sessions and the three promotion
 * workflows turning theatrical RP rehearsal into novel assets:
 *   1. Distill floor range -> `大纲/细纲_第XXX章.md`
 *   2. Polish floor range  -> `正文/第XXX章_章名.md` (with snapshot commit to `main`)
 *   3. Merge branch variables back into `main` via `@opentrope/story-state`
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type {
  BranchMergeReport,
  CharacterCardV3Document,
  FloorNodeRecord,
  LorebookEntryRecord,
  PresetOverlayConfig,
  StoryStateBridge,
} from "../types.ts"
import {
  StreamToDiskPipeline,
  buildChapterFilePath,
  ensureChapterHeading,
  padChapterNumber,
  type StreamToDiskTavernTurnResult,
} from "../pipeline/stream-to-disk.ts"
import { StackedProseCleaner } from "../pipeline/prose-cleaner.ts"
import { PlanWriteGuard } from "./write-guard.ts"

export interface DistillFloorsToOutlineRequest {
  branchId: string
  fromFloor: number
  toFloor: number
  chapterNumber: number
  chapterTitle: string
  volumeNumber?: number
  targetChars?: number
  llmDistiller?: (prompt: string) => Promise<string>
}

export interface DistillFloorsToOutlineResult {
  branchId: string
  floorCount: number
  outlinePath: string
  outlineMarkdown: string
}

export interface PolishFloorsToChapterRequest {
  branchId: string
  fromFloor: number
  toFloor: number
  chapterNumber: number
  chapterTitle: string
  pov?: "first" | "third"
  protagonistName?: string
  providerId?: string
  modelId?: string
  styleGuideText?: string
  characterCard?: CharacterCardV3Document | null
  protagonistCard?: CharacterCardV3Document | null
  lorebookEntries?: LorebookEntryRecord[]
  overlayOverride?: PresetOverlayConfig
  customPolisher?: (prompt: string, cleanedFloors: FloorNodeRecord[]) => Promise<string>
  onChunk?: (delta: string, accumulated: string) => void
  logisticsComplete?: (prompt: string) => Promise<string>
}

export interface PolishFloorsToChapterResult {
  branchId: string
  floorCount: number
  chapterPath: string
  chapterMarkdown: string
  snapshotId?: string
}

export class TavernModeController {
  private readonly bookRoot: string
  private readonly pipeline: StreamToDiskPipeline
  private readonly storyState: StoryStateBridge
  private readonly cleaner: StackedProseCleaner
  private readonly guard: PlanWriteGuard

  constructor(options: {
    bookRoot: string
    pipeline: StreamToDiskPipeline
    storyState: StoryStateBridge
    cleaner?: StackedProseCleaner
    guard?: PlanWriteGuard
  }) {
    this.bookRoot = options.bookRoot
    this.pipeline = options.pipeline
    this.storyState = options.storyState
    this.cleaner = options.cleaner ?? new StackedProseCleaner()
    this.guard = options.guard ?? new PlanWriteGuard(options.bookRoot)
  }

  /**
   * Forks an isolated Copy-on-Write RP rehearsal branch from any existing snapshot ID.
   */
  async forkRehearsalBranch(
    fromSnapshotId: string,
    branchName: string,
  ): Promise<{ branchId: string }> {
    return this.storyState.forkBranch(fromSnapshotId, branchName)
  }

  /**
   * Records a user input floor on the active CoW branch and generates the assistant RP floor.
   */
  async playInteractiveTurn(options: {
    branchId: string
    providerId: string
    modelId: string
    userSpeaker: string
    userInput: string
    assistantSpeaker?: string
    characterCard?: CharacterCardV3Document | null
    protagonistCard?: CharacterCardV3Document | null
    lorebookEntries?: LorebookEntryRecord[]
    overlayOverride?: PresetOverlayConfig
    onChunk?: (delta: string, accumulated: string) => void
    logisticsComplete?: (prompt: string) => Promise<string>
  }): Promise<{
    userFloor: FloorNodeRecord
    assistantTurn: StreamToDiskTavernTurnResult
  }> {
    const existingFloors = await this.storyState.extractFloorRange(options.branchId, 0, 1_000_000)
    const chatHistory = existingFloors.map((f) => ({
      role: f.role,
      content: f.content,
      name: f.speaker,
    }))

    const userFloor = await this.storyState.appendFloor(options.branchId, {
      role: "user",
      speaker: options.userSpeaker,
      content: options.userInput,
    })

    const assistantTurn = await this.pipeline.executeTavernTurn({
      branchId: options.branchId,
      providerId: options.providerId,
      modelId: options.modelId,
      userInput: options.userInput,
      speakerName: options.assistantSpeaker ?? options.characterCard?.data.name,
      chatHistory,
      characterCard: options.characterCard,
      protagonistCard: options.protagonistCard,
      lorebookEntries: options.lorebookEntries,
      overlayOverride: options.overlayOverride,
      onChunk: options.onChunk,
      logisticsComplete: options.logisticsComplete,
    })

    return { userFloor, assistantTurn }
  }

  /**
   * Promotion Workflow #1: Distills a selected range of RP floors into `大纲/细纲_第XXX章.md`.
   */
  async distillFloorsToOutline(
    request: DistillFloorsToOutlineRequest,
  ): Promise<DistillFloorsToOutlineResult> {
    const floors = await this.storyState.extractFloorRange(
      request.branchId,
      request.fromFloor,
      request.toFloor,
    )
    if (floors.length === 0) {
      throw new Error(
        `No floors found in branch '${request.branchId}' for range [${request.fromFloor}, ${request.toFloor}]`,
      )
    }

    const cleanedFloors = floors.map((f) => ({
      ...f,
      content: this.cleaner.clean(f.content, {
        mode: "write",
        stripThinking: true,
        stripInlineVariableTags: true,
        stripLegacyStatusBlocks: true,
        stripFrontendHtml: true,
      }).cleanedProse,
    }))

    let outlineMarkdown: string
    if (request.llmDistiller) {
      const transcript = cleanedFloors
        .map((f) => `[Floor ${f.floorIndex} | ${f.speaker} (${f.role})]\n${f.content}`)
        .join("\n\n")
      const prompt = [
        `请将以下剧场试戏楼层（分支 ${request.branchId}，第 ${request.fromFloor}–${request.toFloor} 楼）提炼为标准小说细纲：`,
        `- 章节：第${request.chapterNumber}章《${request.chapterTitle}》`,
        `- 目标字数：${request.targetChars ?? 2500}`,
        "请包含核心事件、章首钩子、情节细化表（涉及人物与局面结果）与章尾钩子。",
        "",
        transcript,
      ].join("\n")
      outlineMarkdown = await request.llmDistiller(prompt)
    } else {
      const speakers = [...new Set(cleanedFloors.map((f) => f.speaker).filter(Boolean))]
      const firstLine = cleanedFloors[0].content.split("\n")[0]?.slice(0, 80) ?? "紧接上回场景"
      const lastLine =
        cleanedFloors[cleanedFloors.length - 1].content.split("\n").slice(-1)[0]?.slice(0, 80) ??
        "留下新悬念"

      const beatRows = cleanedFloors.map((f, idx) => {
        const snippet = f.content.replace(/\s+/g, " ").slice(0, 90)
        return `| ${idx + 1} | Floor ${f.floorIndex}：${snippet} | ${f.speaker} | 推动当前局面发展 |`
      })

      outlineMarkdown = [
        `# 第${request.chapterNumber}章细纲：${request.chapterTitle}`,
        "",
        `> 来源：tavern 分支 \`${request.branchId}\`（第 ${request.fromFloor}–${request.toFloor} 楼提炼）`,
        "",
        `- 核心事件：围绕 ${speakers.join("、") || "核心角色"} 展开的试戏剧情收编`,
        `- 字数目标：${request.targetChars ?? 2500}`,
        `- 所属卷：第${request.volumeNumber ?? 1}卷`,
        `- 出场角色：${speakers.join("、") || "待补充"}`,
        `- 章首钩子：${firstLine}`,
        `- 章尾钩子：${lastLine}`,
        "",
        "## 情节细化",
        "| 序号 | 关键情节点 | 涉及人物 | 局面结果 |",
        "|---|---|---|---|",
        ...beatRows,
        "",
      ].join("\n")
    }

    const padded = padChapterNumber(request.chapterNumber)
    const outlinePath = path.join(this.bookRoot, "大纲", `细纲_第${padded}章.md`)
    fs.mkdirSync(path.dirname(outlinePath), { recursive: true })
    fs.writeFileSync(outlinePath, outlineMarkdown, "utf-8")

    return {
      branchId: request.branchId,
      floorCount: floors.length,
      outlinePath,
      outlineMarkdown,
    }
  }

  /**
   * Promotion Workflow #2: Polishes a range of RP floors into cohesive novel prose
   * under `正文/第XXX章_章名.md` and commits a snapshot on `main`.
   */
  async polishFloorsToChapter(
    request: PolishFloorsToChapterRequest,
  ): Promise<PolishFloorsToChapterResult> {
    const floors = await this.storyState.extractFloorRange(
      request.branchId,
      request.fromFloor,
      request.toFloor,
    )
    if (floors.length === 0) {
      throw new Error(
        `No floors found in branch '${request.branchId}' for range [${request.fromFloor}, ${request.toFloor}]`,
      )
    }

    const cleanedFloors = floors.map((f) => ({
      ...f,
      content: this.cleaner.clean(f.content, {
        mode: "write",
        stripThinking: true,
        stripInlineVariableTags: true,
        stripLegacyStatusBlocks: true,
        stripFrontendHtml: true,
      }).cleanedProse,
    }))

    const povInstruction =
      request.pov === "first"
        ? "统一使用第一人称「我」视角润色"
        : `统一使用第三人称视角润色（主角名：${request.protagonistName ?? "主角"}，将第二人称「你」自然转为第三人称）`

    const transcript = cleanedFloors
      .map((f) => `[Floor ${f.floorIndex} | ${f.speaker}]\n${f.content}`)
      .join("\n\n")

    const polishPrompt = [
      `将以下 tavern 剧场楼层润色收编为第${request.chapterNumber}章《${request.chapterTitle}》的正式小说正文：`,
      `1. ${povInstruction}；`,
      "2. 将玩家的简短行动指令自然扩写为具象动作与心理描写；",
      "3. 去除一切聊天痕迹、选项按钮与状态面板，保留完整剧情因果与人物情绪。",
      "",
      transcript,
    ].join("\n")

    const chapterPath = buildChapterFilePath(
      this.bookRoot,
      request.chapterNumber,
      request.chapterTitle,
    )
    // Explicitly authorize promotion write through WriteGuard
    this.guard.assertAllowed("tavern", chapterPath, "write", { authorizedPromotion: true })

    let chapterMarkdown: string
    let snapshotId: string | undefined

    if (request.customPolisher) {
      const polished = await request.customPolisher(polishPrompt, cleanedFloors)
      chapterMarkdown = ensureChapterHeading(polished, request.chapterNumber, request.chapterTitle)
      fs.mkdirSync(path.dirname(chapterPath), { recursive: true })
      fs.writeFileSync(chapterPath, chapterMarkdown, "utf-8")
      const committed = await this.storyState.commitChapterSnapshot({
        chapterNumber: request.chapterNumber,
        chapterTitle: request.chapterTitle,
        filePath: chapterPath,
        prose: chapterMarkdown,
      })
      snapshotId = committed.snapshotId
    } else if (request.providerId && request.modelId) {
      const draftRes = await this.pipeline.executeChapterDraft({
        bookRoot: this.bookRoot,
        chapterNumber: request.chapterNumber,
        chapterTitle: request.chapterTitle,
        providerId: request.providerId,
        modelId: request.modelId,
        branchId: "main",
        outlineText: polishPrompt,
        styleGuideText: request.styleGuideText,
        characterCard: request.characterCard,
        protagonistCard: request.protagonistCard,
        lorebookEntries: request.lorebookEntries,
        overlayOverride: request.overlayOverride,
        onChunk: request.onChunk,
        logisticsComplete: request.logisticsComplete,
      })
      chapterMarkdown = draftRes.cleanedProse
      snapshotId = draftRes.snapshotId
    } else {
      // Deterministic offline polish fallback: merges cleaned floor prose with quote-aware POV normalization
      const protagonist = request.protagonistName ?? "他"
      const mergedParagraphs = cleanedFloors
        .map((f) => {
          if (request.pov !== "first") {
            const segments = f.content.split(/(“[^”]*”|「[^」]*」|"[^"]*")/g)
            return segments
              .map((seg, idx) => (idx % 2 === 1 ? seg : seg.replace(/你/g, protagonist)))
              .join("")
          }
          return f.content
        })
        .filter(Boolean)
        .join("\n")
      chapterMarkdown = ensureChapterHeading(
        mergedParagraphs,
        request.chapterNumber,
        request.chapterTitle,
      )
      fs.mkdirSync(path.dirname(chapterPath), { recursive: true })
      fs.writeFileSync(chapterPath, chapterMarkdown, "utf-8")
      const committed = await this.storyState.commitChapterSnapshot({
        chapterNumber: request.chapterNumber,
        chapterTitle: request.chapterTitle,
        filePath: chapterPath,
        prose: chapterMarkdown,
      })
      snapshotId = committed.snapshotId
    }

    return {
      branchId: request.branchId,
      floorCount: floors.length,
      chapterPath,
      chapterMarkdown,
      snapshotId,
    }
  }

  /**
   * Promotion Workflow #3: Merges isolated CoW branch variable updates back into `main`.
   */
  async mergeBranchVariablesToMain(
    branchId: string,
    strategy: "prefer_branch" | "prefer_main" | "three_way" | "manual" = "three_way",
  ): Promise<BranchMergeReport> {
    return this.storyState.mergeVariablesToMain(branchId, strategy)
  }
}
