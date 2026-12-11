/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Hierarchical Plot Summary Engine: floor micro-summaries -> chapter summaries -> volume rollups
 * with token-budgeted contextual recall.
 */

import { MAIN_BRANCH_ID, type StoryStateStore } from "../store/story-state-store.ts"
import type {
  ExtractedFloorRange,
  PlotSummaryRecord,
  RecalledSummaryContext,
} from "../types.ts"
import { estimateTokens, truncateToTokenBudget, type TokenEstimator } from "./tokens.ts"

export interface RecordFloorMicroSummaryInput {
  id?: string
  branchId: string
  fromFloor: number
  toFloor: number
  title: string
  content: string
  keyFacts?: string[]
  sourceSnapshotIds?: string[]
  volumeNumber?: number | null
  chapterNumber?: number | null
}

export interface RecordChapterSummaryInput {
  id?: string
  branchId?: string
  volumeNumber: number
  chapterNumber: number
  title: string
  content: string
  keyFacts?: string[]
  sourceSnapshotIds?: string[]
}

export interface RecordVolumeRollupInput {
  id?: string
  branchId?: string
  volumeNumber: number
  fromChapter: number
  toChapter: number
  title: string
  content: string
  keyFacts?: string[]
  sourceSnapshotIds?: string[]
}

export interface RecallSummariesOptions {
  /** Maximum total tokens allowed for the recalled summary bundle. */
  maxTokens: number
  /** Current volume number to prioritize current-volume chapters over older volumes. */
  currentVolume?: number
  /** Current chapter number (chapters newer than this are excluded if set). */
  currentChapter?: number
  /** Number of most recent chapter summaries to prioritize in full fidelity. Defaults to 3. */
  recentChapterCount?: number
  /** Whether to include floor_micro summaries (useful in tavern or mid-chapter sessions). Defaults to true. */
  includeMicroSummaries?: boolean
  /** Optional custom token estimator. */
  tokenEstimator?: TokenEstimator
}

export interface SummaryPromptPair {
  systemPrompt: string
  userPrompt: string
}

function formatSummaryItem(item: PlotSummaryRecord): string {
  let heading: string
  if (item.level === "volume") {
    const span =
      item.fromChapter !== null && item.toChapter !== null
        ? `（第 ${item.fromChapter}–${item.toChapter} 章）`
        : ""
    heading = `【第 ${item.volumeNumber ?? "?"} 卷总览】${item.title}${span}`
  } else if (item.level === "chapter") {
    heading = `【第 ${item.chapterNumber ?? "?"} 章】${item.title}`
  } else {
    const span =
      item.fromFloor !== null && item.toFloor !== null
        ? `#${item.fromFloor}–#${item.toFloor}`
        : ""
    heading = `【剧场分段 ${span}】${item.title}`
  }

  const lines = [heading, item.content.trim()]
  if (item.keyFacts.length > 0) {
    lines.push(`关键事实：${item.keyFacts.join("；")}`)
  }
  return lines.join("\n")
}

function isChapterCoveredByVolume(
  chapter: PlotSummaryRecord,
  selectedVolumes: readonly PlotSummaryRecord[],
): boolean {
  if (chapter.chapterNumber === null) return false
  for (const vol of selectedVolumes) {
    if (
      vol.volumeNumber !== null &&
      chapter.volumeNumber !== null &&
      vol.volumeNumber === chapter.volumeNumber
    ) {
      if (vol.fromChapter === null || vol.toChapter === null) {
        return true
      }
      if (chapter.chapterNumber >= vol.fromChapter && chapter.chapterNumber <= vol.toChapter) {
        return true
      }
    }
  }
  return false
}

export class SummaryEngine {
  public readonly store: StoryStateStore
  private readonly estimator: TokenEstimator

  constructor(store: StoryStateStore, options?: { tokenEstimator?: TokenEstimator }) {
    this.store = store
    this.estimator = options?.tokenEstimator ?? estimateTokens
  }

  public recordFloorMicroSummary(input: RecordFloorMicroSummaryInput): PlotSummaryRecord {
    const branch = this.store.resolveBranch(input.branchId)
    const formatted = `${input.title}\n${input.content}\n${(input.keyFacts ?? []).join(" ")}`
    return this.store.upsertSummary({
      id: input.id,
      branchId: branch.id,
      level: "floor_micro",
      volumeNumber: input.volumeNumber ?? null,
      chapterNumber: input.chapterNumber ?? null,
      fromFloor: input.fromFloor,
      toFloor: input.toFloor,
      title: input.title,
      content: input.content.trim(),
      keyFacts: input.keyFacts ?? [],
      tokenEstimate: this.estimator(formatted),
      sourceSnapshotIds: input.sourceSnapshotIds ?? [],
    })
  }

  public recordChapterSummary(input: RecordChapterSummaryInput): PlotSummaryRecord {
    const branch = this.store.resolveBranch(input.branchId ?? MAIN_BRANCH_ID)
    const formatted = `${input.title}\n${input.content}\n${(input.keyFacts ?? []).join(" ")}`
    return this.store.upsertSummary({
      id: input.id ?? `sum_ch_${branch.id}_v${input.volumeNumber}_c${input.chapterNumber}`,
      branchId: branch.id,
      level: "chapter",
      volumeNumber: input.volumeNumber,
      chapterNumber: input.chapterNumber,
      fromChapter: input.chapterNumber,
      toChapter: input.chapterNumber,
      title: input.title,
      content: input.content.trim(),
      keyFacts: input.keyFacts ?? [],
      tokenEstimate: this.estimator(formatted),
      sourceSnapshotIds: input.sourceSnapshotIds ?? [],
    })
  }

  public recordVolumeRollup(input: RecordVolumeRollupInput): PlotSummaryRecord {
    const branch = this.store.resolveBranch(input.branchId ?? MAIN_BRANCH_ID)
    const formatted = `${input.title}\n${input.content}\n${(input.keyFacts ?? []).join(" ")}`
    return this.store.upsertSummary({
      id: input.id ?? `sum_vol_${branch.id}_v${input.volumeNumber}`,
      branchId: branch.id,
      level: "volume",
      volumeNumber: input.volumeNumber,
      fromChapter: input.fromChapter,
      toChapter: input.toChapter,
      title: input.title,
      content: input.content.trim(),
      keyFacts: input.keyFacts ?? [],
      tokenEstimate: this.estimator(formatted),
      sourceSnapshotIds: input.sourceSnapshotIds ?? [],
    })
  }

  /**
   * Deterministically synthesizes a volume rollup summary from stored chapter summaries
   * for zero-LLM offline compression or immediate archive snapshots.
   */
  public rollupVolumeDeterministically(
    branchId: string,
    volumeNumber: number,
    options?: { title?: string; maxTokens?: number },
  ): PlotSummaryRecord {
    const branch = this.store.resolveBranch(branchId)
    const chapters = this.store
      .listSummaries(branch.id, "chapter")
      .filter((s) => s.volumeNumber === volumeNumber)
      .sort((a, b) => (a.chapterNumber ?? 0) - (b.chapterNumber ?? 0))

    if (chapters.length === 0) {
      throw new Error(
        `No chapter summaries found for volume ${volumeNumber} on branch "${branch.name}"`,
      )
    }

    const fromChapter = chapters[0].chapterNumber ?? 1
    const toChapter = chapters[chapters.length - 1].chapterNumber ?? chapters.length
    const title = options?.title ?? `第 ${volumeNumber} 卷全卷汇总`
    const keyFacts: string[] = []
    const seenFacts = new Set<string>()
    const segments: string[] = []

    for (const ch of chapters) {
      const firstSentence = ch.content.split(/(?<=[。！？.!?\n])/)[0]?.trim() || ch.content.trim()
      segments.push(`第${ch.chapterNumber ?? "?"}章（${ch.title}）：${firstSentence}`)
      for (const fact of ch.keyFacts) {
        if (!seenFacts.has(fact)) {
          seenFacts.add(fact)
          keyFacts.push(fact)
        }
      }
    }

    let content = segments.join("\n")
    if (options?.maxTokens) {
      content = truncateToTokenBudget(content, options.maxTokens, this.estimator)
    }

    return this.recordVolumeRollup({
      branchId: branch.id,
      volumeNumber,
      fromChapter,
      toChapter,
      title,
      content,
      keyFacts: keyFacts.slice(0, 12),
      sourceSnapshotIds: chapters.flatMap((c) => c.sourceSnapshotIds),
    })
  }

  /**
   * Recalls hierarchical plot summaries within a strict token budget:
   * 1) Immediate recency: recent floor micro-summaries + latest N chapter summaries
   * 2) Older completed volumes via volume rollups
   * 3) Intermediate chapters in the active volume not yet rolled up
   */
  public recallSummaries(
    branchId: string = MAIN_BRANCH_ID,
    options: RecallSummariesOptions,
  ): RecalledSummaryContext {
    const estimator = options.tokenEstimator ?? this.estimator
    const maxTokens = Math.max(0, Math.floor(options.maxTokens))
    const recentChapterCount = options.recentChapterCount ?? 3
    const includeMicro = options.includeMicroSummaries ?? true

    const branch = this.store.resolveBranch(branchId)
    const allSummaries = this.store.listSummaries(branch.id)

    const volumes = allSummaries
      .filter((s) => s.level === "volume")
      .filter((s) => options.currentVolume === undefined || (s.volumeNumber ?? 0) <= options.currentVolume)
      .sort((a, b) => (b.volumeNumber ?? 0) - (a.volumeNumber ?? 0))

    const chapters = allSummaries
      .filter((s) => s.level === "chapter")
      .filter((s) => options.currentChapter === undefined || (s.chapterNumber ?? 0) <= options.currentChapter)
      .sort((a, b) => (b.chapterNumber ?? 0) - (a.chapterNumber ?? 0))

    const micros = includeMicro
      ? allSummaries
          .filter((s) => s.level === "floor_micro")
          .sort((a, b) => (b.toFloor ?? 0) - (a.toFloor ?? 0))
      : []

    if (maxTokens === 0 || (volumes.length === 0 && chapters.length === 0 && micros.length === 0)) {
      return {
        items: [],
        formattedText: "",
        totalTokens: 0,
        maxTokens,
        budgetUsedRatio: 0,
        truncatedCount: allSummaries.length,
        breakdown: { volumeCount: 0, chapterCount: 0, microCount: 0 },
      }
    }

    const recentChapters = chapters.slice(0, recentChapterCount)
    const olderChapters = chapters.slice(recentChapterCount)

    // Prioritize order: latest micro -> recent chapters -> volume rollups -> older uncovered chapters
    const priorityQueue: PlotSummaryRecord[] = [
      ...micros.slice(0, 3),
      ...recentChapters,
      ...volumes,
      ...olderChapters,
      ...micros.slice(3),
    ]

    const chosen: PlotSummaryRecord[] = []
    const chosenIds = new Set<string>()
    const chosenVolumes: PlotSummaryRecord[] = []
    let usedTokens = 0
    let truncatedCount = 0

    const separatorCost = estimator("\n\n")

    for (const candidate of priorityQueue) {
      if (chosenIds.has(candidate.id)) continue

      // Skip older chapter summaries already covered by a selected volume rollup
      if (
        candidate.level === "chapter" &&
        !recentChapters.some((rc) => rc.id === candidate.id) &&
        isChapterCoveredByVolume(candidate, chosenVolumes)
      ) {
        truncatedCount++
        continue
      }

      const rendered = formatSummaryItem(candidate)
      const cost = estimator(rendered) + (chosen.length > 0 ? separatorCost : 0)

      if (usedTokens + cost <= maxTokens) {
        chosen.push(candidate)
        chosenIds.add(candidate.id)
        if (candidate.level === "volume") {
          chosenVolumes.push(candidate)
        }
        usedTokens += cost
      } else if (chosen.length === 0) {
        // Always fit at least the highest-priority item gracefully truncated to budget
        const trimmedContent = truncateToTokenBudget(rendered, maxTokens, estimator)
        const synthetic: PlotSummaryRecord = {
          ...candidate,
          content: trimmedContent,
          keyFacts: [],
          tokenEstimate: estimator(trimmedContent),
        }
        chosen.push(synthetic)
        chosenIds.add(candidate.id)
        usedTokens = estimator(trimmedContent)
        truncatedCount++
        break
      } else {
        truncatedCount++
      }
    }

    // Order selected items chronologically for natural narrative reading:
    // volume rollups -> chapter summaries -> floor micro-summaries
    const levelRank = (level: PlotSummaryRecord["level"]): number =>
      level === "volume" ? 0 : level === "chapter" ? 1 : 2

    chosen.sort((a, b) => {
      const lr = levelRank(a.level) - levelRank(b.level)
      if (lr !== 0) return lr
      if (a.level === "volume") return (a.volumeNumber ?? 0) - (b.volumeNumber ?? 0)
      if (a.level === "chapter") return (a.chapterNumber ?? 0) - (b.chapterNumber ?? 0)
      return (a.fromFloor ?? 0) - (b.fromFloor ?? 0)
    })

    const blocks = chosen.map((item) =>
      // If we replaced content with already-formatted truncated text on budget overflow, emit directly
      item.content.startsWith("【") ? item.content : formatSummaryItem(item),
    )
    let formattedText = blocks.join("\n\n")
    let totalTokens = estimator(formattedText)

    // Final safety guarantee: never exceed maxTokens
    if (totalTokens > maxTokens) {
      formattedText = truncateToTokenBudget(formattedText, maxTokens, estimator)
      totalTokens = estimator(formattedText)
    }

    return {
      items: chosen,
      formattedText,
      totalTokens,
      maxTokens,
      budgetUsedRatio: maxTokens > 0 ? Number((totalTokens / maxTokens).toFixed(4)) : 0,
      truncatedCount,
      breakdown: {
        volumeCount: chosen.filter((i) => i.level === "volume").length,
        chapterCount: chosen.filter((i) => i.level === "chapter").length,
        microCount: chosen.filter((i) => i.level === "floor_micro").length,
      },
    }
  }

  public buildFloorMicroSummaryPrompt(extracted: ExtractedFloorRange): SummaryPromptPair {
    return {
      systemPrompt: [
        "你是 OpenTrope 独立后勤总结器。请客观凝练地提炼给定剧场楼层的剧情分段摘要。",
        "输出严格 JSON：{\"title\": \"分段标题\", \"text\": \"120~250字客观摘要\", \"keyFacts\": [\"关键事实1\", \"关键事实2\"]}",
      ].join("\n"),
      userPrompt: [
        `分支：${extracted.branchName} | 楼层范围：#${extracted.fromFloor}–#${extracted.toFloor}`,
        "",
        "【楼层原文】",
        extracted.combinedText,
      ].join("\n"),
    }
  }

  public buildChapterSummaryPrompt(input: {
    volumeNumber: number
    chapterNumber: number
    title: string
    content: string
  }): SummaryPromptPair {
    return {
      systemPrompt: [
        "你是 OpenTrope 章节归档总结器。请提炼本章事件因果、角色位置/关系变化、伏笔推进与留白。",
        "输出严格 JSON：{\"title\": \"章名\", \"text\": \"180~350字章节摘要\", \"keyFacts\": [\"关键事件或状态变动\"]}",
      ].join("\n"),
      userPrompt: [
        `第 ${input.volumeNumber} 卷 · 第 ${input.chapterNumber} 章《${input.title}》`,
        "",
        "【正文】",
        input.content,
      ].join("\n"),
    }
  }

  public buildVolumeRollupPrompt(input: {
    volumeNumber: number
    chapterSummaries: readonly PlotSummaryRecord[]
  }): SummaryPromptPair {
    const joined = input.chapterSummaries
      .map((c) => `第${c.chapterNumber ?? "?"}章《${c.title}》：${c.content}`)
      .join("\n")
    return {
      systemPrompt: [
        "你是 OpenTrope 全卷记忆压缩器。请将本卷逐章摘要整合为高密度的全卷主线记忆。",
        "保留关键转折、未回收伏笔与核心人际格局变化，去除局部琐碎细节。",
        "输出严格 JSON：{\"title\": \"卷标题\", \"text\": \"350~600字全卷摘要\", \"keyFacts\": [\"本卷核心里程碑\"]}",
      ].join("\n"),
      userPrompt: [`第 ${input.volumeNumber} 卷章节摘要汇总：`, "", joined].join("\n"),
    }
  }
}
