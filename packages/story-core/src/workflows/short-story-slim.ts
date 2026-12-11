/**
 * @opentrope/story-core — Short-Story Slim Mode Pipeline
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Implements precision subtraction for commercial short stories:
 *   - `story-short-write` stays strictly lean with 3 flat files:
 *     `设定.md`, `小节大纲.md`, `正文.md` — ZERO `tavern/` folder,
 *     ZERO `追踪/state.db`, ZERO heavy variable-tree overhead.
 *   - `story-short-analyze` / short `story-import` supports an explicit
 *     opt-in `generateTavernPack` toggle (default `false`) to build playable
 *     opening CCv3 cards from high-tension short stories when requested.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import {
  AnalyzeTavernExporter,
  type AnalyzedBookBundle,
  type DualLayerExportResult,
} from "./analyze-tavern-exporter.ts"

export interface ShortStoryInitOptions {
  title: string
  platform: string
  genre: string
  targetEmotion: string
  targetCharsRange?: string
  oneLinePitch: string
  openingHookDraft: string
  sections?: Array<{
    stage: string
    summary: string
    emotion: string
    endingHook: string
    targetChars: number
  }>
}

export interface ShortStoryLayoutAudit {
  isSlimCompliant: boolean
  presentCoreFiles: string[]
  missingCoreFiles: string[]
  forbiddenHeavyArtifacts: string[]
}

export interface ShortStoryProseMetrics {
  totalChars: number
  introChars: number
  sectionCount: number
  paragraphCount: number
  averageParagraphChars: number
  singleSentenceParagraphRatio: number
  dialogueLineRatio: number
  detectedQuoteStyle: "curly" | "corner" | "mixed" | "none"
  detectedPov: "first" | "third" | "mixed"
  estimatedPaywallRatio: number | null
}

const SLIM_CORE_FILES = ["设定.md", "小节大纲.md", "正文.md"] as const
const FORBIDDEN_HEAVY_PATHS = ["tavern", "追踪", "追踪/state.db", "追踪/variables.current.json"] as const

export class ShortStorySlimPipeline {
  private readonly exporter: AnalyzeTavernExporter

  constructor(exporter?: AnalyzeTavernExporter) {
    this.exporter = exporter ?? new AnalyzeTavernExporter()
  }

  /**
   * Initializes a lean 3-file short-story project (`设定.md`, `小节大纲.md`, `正文.md`)
   * with zero tavern or variable-tree directories.
   */
  initializeShortProject(
    shortBookDir: string,
    options: ShortStoryInitOptions,
  ): {
    settingPath: string
    outlinePath: string
    prosePath: string
    audit: ShortStoryLayoutAudit
  } {
    fs.mkdirSync(shortBookDir, { recursive: true })

    const settingPath = path.join(shortBookDir, "设定.md")
    const outlinePath = path.join(shortBookDir, "小节大纲.md")
    const prosePath = path.join(shortBookDir, "正文.md")

    const settingMd = [
      `## 短篇核心框架`,
      "",
      `### 基本信息`,
      `- 标题（暂定）：${options.title}`,
      `- 目标字数：${options.targetCharsRange ?? "9500-12000"} 字`,
      `- 目标平台：${options.platform}`,
      `- 题材：${options.genre}`,
      `- 目标情绪：${options.targetEmotion}`,
      "",
      `### 一句话梗概`,
      options.oneLinePitch,
      "",
      `### 导语草稿`,
      options.openingHookDraft,
      "",
    ].join("\n")

    const sectionRows = (options.sections ?? []).map(
      (s) =>
        `| ${s.stage} | ${s.summary} | ${s.emotion} | ${s.endingHook} | ${s.targetChars} |`,
    )
    const outlineMd = [
      "| 在全篇哪一段 | 这节发生的事 | 情绪 | 节尾停在哪 | 目标字数 |",
      "|---|---|---|---|---|",
      ...sectionRows,
      "",
    ].join("\n")

    fs.writeFileSync(settingPath, settingMd, "utf-8")
    fs.writeFileSync(outlinePath, outlineMd, "utf-8")
    if (!fs.existsSync(prosePath)) {
      fs.writeFileSync(prosePath, "", "utf-8")
    }

    return {
      settingPath,
      outlinePath,
      prosePath,
      audit: this.auditSlimLayout(shortBookDir),
    }
  }

  /**
   * Verifies that a short-story project adheres strictly to the 3-file slim contract
   * with zero `tavern/` or `追踪/` state-database overhead.
   */
  auditSlimLayout(shortBookDir: string): ShortStoryLayoutAudit {
    const presentCoreFiles: string[] = []
    const missingCoreFiles: string[] = []
    for (const file of SLIM_CORE_FILES) {
      if (fs.existsSync(path.join(shortBookDir, file))) {
        presentCoreFiles.push(file)
      } else {
        missingCoreFiles.push(file)
      }
    }

    const forbiddenHeavyArtifacts: string[] = []
    for (const forbidden of FORBIDDEN_HEAVY_PATHS) {
      if (fs.existsSync(path.join(shortBookDir, forbidden))) {
        forbiddenHeavyArtifacts.push(forbidden)
      }
    }

    return {
      isSlimCompliant: missingCoreFiles.length === 0 && forbiddenHeavyArtifacts.length === 0,
      presentCoreFiles,
      missingCoreFiles,
      forbiddenHeavyArtifacts,
    }
  }

  /**
   * Computes deterministic vertical-readability & commercial pacing metrics on short prose.
   */
  measureShortStoryMetrics(proseText: string): ShortStoryProseMetrics {
    const normalized = proseText.replace(/\r\n/g, "\n").trim()
    if (!normalized) {
      return {
        totalChars: 0,
        introChars: 0,
        sectionCount: 0,
        paragraphCount: 0,
        averageParagraphChars: 0,
        singleSentenceParagraphRatio: 0,
        dialogueLineRatio: 0,
        detectedQuoteStyle: "none",
        detectedPov: "first",
        estimatedPaywallRatio: null,
      }
    }

    const lines = normalized.split("\n").map((l) => l.trim()).filter(Boolean)
    const sectionHeaderRegex = /^(?:###\s*)?(?:第\s*\d+\s*章|\d+\.)\s*$/

    let introChars = 0
    const sectionIndices: number[] = []
    const contentParagraphs: string[] = []

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (sectionHeaderRegex.test(line)) {
        sectionIndices.push(contentParagraphs.length)
        continue
      }
      contentParagraphs.push(line)
      if (sectionIndices.length === 0) {
        introChars += line.replace(/\s+/g, "").length
      }
    }

    const totalChars = contentParagraphs.reduce((sum, p) => sum + p.replace(/\s+/g, "").length, 0)
    const paragraphCount = contentParagraphs.length
    const averageParagraphChars = paragraphCount > 0 ? Math.round(totalChars / paragraphCount) : 0

    let singleSentenceCount = 0
    let dialogueLines = 0
    let curlyCount = 0
    let cornerCount = 0
    let firstPersonHits = 0
    let thirdPersonHits = 0

    for (const p of contentParagraphs) {
      const sentenceEndings = (p.match(/[。！？!?]/g) ?? []).length
      if (sentenceEndings <= 1) singleSentenceCount += 1
      if (/[“”「」]/.test(p)) dialogueLines += 1
      curlyCount += (p.match(/[“”]/g) ?? []).length
      cornerCount += (p.match(/[「」]/g) ?? []).length
      firstPersonHits += (p.match(/我/g) ?? []).length
      thirdPersonHits += (p.match(/[他她]/g) ?? []).length
    }

    const detectedQuoteStyle: ShortStoryProseMetrics["detectedQuoteStyle"] =
      curlyCount > 0 && cornerCount > 0
        ? "mixed"
        : curlyCount > 0
          ? "curly"
          : cornerCount > 0
            ? "corner"
            : "none"

    const detectedPov: ShortStoryProseMetrics["detectedPov"] =
      firstPersonHits > thirdPersonHits * 1.3
        ? "first"
        : thirdPersonHits > firstPersonHits * 1.3
          ? "third"
          : "mixed"

    // Estimate paywall point after section 3 (index 3 in sectionIndices -> start of section 4)
    let estimatedPaywallRatio: number | null = null
    if (sectionIndices.length >= 4 && totalChars > 0) {
      const cutoffParagraphIdx = sectionIndices[3]
      const freeChars = contentParagraphs
        .slice(0, cutoffParagraphIdx)
        .reduce((sum, p) => sum + p.replace(/\s+/g, "").length, 0)
      estimatedPaywallRatio = Number((freeChars / totalChars).toFixed(3))
    }

    return {
      totalChars,
      introChars,
      sectionCount: sectionIndices.length,
      paragraphCount,
      averageParagraphChars,
      singleSentenceParagraphRatio:
        paragraphCount > 0 ? Number((singleSentenceCount / paragraphCount).toFixed(3)) : 0,
      dialogueLineRatio:
        paragraphCount > 0 ? Number((dialogueLines / paragraphCount).toFixed(3)) : 0,
      detectedQuoteStyle,
      detectedPov,
      estimatedPaywallRatio,
    }
  }

  /**
   * Optional opt-in Tavern card export toggle for `story-short-analyze` and short `story-import`.
   * Defaults to `generateTavernPack = false` (zero tavern artifacts generated).
   */
  maybeExportShortTavernPack(
    bundle: AnalyzedBookBundle,
    analysisDir: string,
    options?: { generateTavernPack?: boolean },
  ): DualLayerExportResult | null {
    if (!options?.generateTavernPack) {
      return null
    }
    return this.exporter.exportDualLayer(bundle, analysisDir)
  }
}
