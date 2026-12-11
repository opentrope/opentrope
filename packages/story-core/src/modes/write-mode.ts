/**
 * @opentrope/story-core — `write` Mode Controller
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Orchestrates serialized chapter drafting (via Stream-to-Disk), chapter revision
 * with backup safety, multi-perspective adversarial review (`full`/`lean`/`solo`),
 * 3-layer deslopping, and versioned snapshot commits via `@opentrope/story-state`.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type { StoryStateBridge, SubagentName } from "../types.ts"
import {
  StreamToDiskPipeline,
  buildChapterFilePath,
  countChineseProseChars,
  padChapterNumber,
  type StreamToDiskChapterRequest,
  type StreamToDiskChapterResult,
} from "../pipeline/stream-to-disk.ts"
import { StackedProseCleaner } from "../pipeline/prose-cleaner.ts"

export type ReviewMode = "full" | "lean" | "solo"
export type ReviewSeverity = "S1" | "S2" | "S3" | "S4"
export type ReviewCategory =
  | "structure"
  | "character"
  | "prose"
  | "consistency"
  | "platform"
  | "factual"
  | "format"
  | "causal"
  | "rule_boundary"

export interface ReviewFinding {
  severity: ReviewSeverity
  category: ReviewCategory
  location: string
  evidence: string
  issue: string
  fix: string
  reviewer: SubagentName | "solo"
}

export interface ReviewReport {
  requestedMode: ReviewMode
  actualMode: ReviewMode
  degradedReason?: string
  verdict: "APPROVE" | "CONCERNS" | "REJECT"
  reviewersInvoked: Array<SubagentName | "solo">
  findings: ReviewFinding[]
  countsBySeverity: Record<ReviewSeverity, number>
}

export interface SubagentReviewRunner {
  (subagent: SubagentName, targetFiles: string[], contextSummary: string): Promise<ReviewFinding[]>
}

export interface DeslopDiagnosis {
  filePath: string
  charCount: number
  expressionSignals: Array<{ line: number; rule: string; excerpt: string }>
  craftSignals: string[]
  hygieneWarnings: string[]
  backupPath?: string
  revised?: boolean
}

const REVIEW_MODE_AGENTS: Record<Exclude<ReviewMode, "solo">, SubagentName[]> = {
  full: ["story-architect", "character-designer", "narrative-writer", "consistency-checker"],
  lean: ["story-architect", "consistency-checker"],
}

const AI_EXPRESSION_SIGNALS: Array<{ rule: string; regex: RegExp }> = [
  { rule: "ai_cliche_air_froze", regex: /空气仿佛凝固|空气瞬间凝固|时间仿佛静止/ },
  { rule: "ai_cliche_eyes_flashed", regex: /眼中闪过一丝|眸中闪过一抹|眼底划过一道/ },
  { rule: "ai_cliche_not_only_but", regex: /不仅如此，更重要的是|毋庸置疑的是|总而言之/ },
  { rule: "ai_cliche_heart_sank_combo", regex: /嘴角勾起一抹(?:不易察觉的|冰冷的|意味深长的)?弧度/ },
  { rule: "malformed_dash", regex: /--|—(?!—)/ },
]

export class WriteModeController {
  private readonly bookRoot: string
  private readonly pipeline: StreamToDiskPipeline
  private readonly storyState?: StoryStateBridge
  private readonly cleaner: StackedProseCleaner

  constructor(options: {
    bookRoot: string
    pipeline: StreamToDiskPipeline
    storyState?: StoryStateBridge
    cleaner?: StackedProseCleaner
  }) {
    this.bookRoot = options.bookRoot
    this.pipeline = options.pipeline
    this.storyState = options.storyState
    this.cleaner = options.cleaner ?? new StackedProseCleaner()
  }

  /**
   * Drafts a chapter using Stream-to-Disk and commits its snapshot.
   */
  async draftChapter(
    request: Omit<StreamToDiskChapterRequest, "bookRoot">,
  ): Promise<StreamToDiskChapterResult> {
    return this.pipeline.executeChapterDraft({
      ...request,
      bookRoot: this.bookRoot,
    })
  }

  /**
   * Backs up an existing chapter file and executes a targeted Stream-to-Disk revision.
   */
  async reviseChapter(
    request: Omit<StreamToDiskChapterRequest, "bookRoot"> & {
      revisionDirectives: string
    },
  ): Promise<StreamToDiskChapterResult & { backupPath: string | null }> {
    const existingPath = buildChapterFilePath(
      this.bookRoot,
      request.chapterNumber,
      request.chapterTitle,
    )
    let backupPath: string | null = null
    let existingContent = ""

    if (fs.existsSync(existingPath)) {
      existingContent = fs.readFileSync(existingPath, "utf-8")
      const backupDir = path.join(this.bookRoot, ".opentrope", "backups")
      fs.mkdirSync(backupDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, "-")
      backupPath = path.join(
        backupDir,
        `ch${padChapterNumber(request.chapterNumber)}_${stamp}.md`,
      )
      fs.writeFileSync(backupPath, existingContent, "utf-8")
    }

    const mergedInstructions = [
      request.additionalInstructions ?? "",
      `【本轮修改指令】\n${request.revisionDirectives}`,
      existingContent ? `【待修订原稿】\n${existingContent}` : "",
    ]
      .filter(Boolean)
      .join("\n\n")

    const result = await this.pipeline.executeChapterDraft({
      ...request,
      bookRoot: this.bookRoot,
      additionalInstructions: mergedInstructions,
    })

    return { ...result, backupPath }
  }

  /**
   * Runs multi-perspective adversarial review (`full` / `lean` / `solo` with automatic fallback).
   */
  async runMultiPerspectiveReview(options: {
    mode: ReviewMode
    targetFiles: string[]
    contextSummary?: string
    availableSubagents?: ReadonlySet<SubagentName>
    runner?: SubagentReviewRunner
    soloRunner?: (targetFiles: string[], contextSummary: string) => Promise<ReviewFinding[]>
  }): Promise<ReviewReport> {
    const summary = options.contextSummary ?? ""
    let actualMode: ReviewMode = options.mode
    let degradedReason: string | undefined

    const allFindings: ReviewFinding[] = []
    let reviewersInvoked: Array<SubagentName | "solo"> = []

    if (options.mode !== "solo") {
      const required = REVIEW_MODE_AGENTS[options.mode]
      const missing = options.availableSubagents
        ? required.filter((agent) => !options.availableSubagents!.has(agent))
        : []

      if (!options.runner || missing.length > 0) {
        actualMode = "solo"
        degradedReason =
          missing.length > 0
            ? `Missing reviewer subagents: ${missing.join(", ")}`
            : "Subagent review runner unavailable"
      } else {
        try {
          const settled = await Promise.all(
            required.map(async (agent) => {
              const findings = await options.runner!(agent, options.targetFiles, summary)
              return findings.map((f) => ({ ...f, reviewer: agent }))
            }),
          )
          for (const batch of settled) {
            allFindings.push(...batch)
          }
          reviewersInvoked = [...required]
        } catch (err) {
          actualMode = "solo"
          degradedReason = `Parallel reviewer dispatch failed: ${err instanceof Error ? err.message : String(err)}`
          allFindings.length = 0
        }
      }
    }

    if (actualMode === "solo") {
      reviewersInvoked = ["solo"]
      if (options.soloRunner) {
        const soloFindings = await options.soloRunner(options.targetFiles, summary)
        allFindings.push(...soloFindings.map((f) => ({ ...f, reviewer: "solo" as const })))
      } else {
        // Deterministic baseline audit when running offline without LLM soloRunner
        for (const filePath of options.targetFiles) {
          if (!fs.existsSync(filePath)) continue
          const diag = this.diagnoseDeslopSignals(filePath)
          for (const sig of diag.expressionSignals) {
            allFindings.push({
              severity: "S3",
              category: "prose",
              location: `${filePath}:${sig.line}`,
              evidence: sig.excerpt,
              issue: `Expression pattern '${sig.rule}' flagged during deterministic check`,
              fix: "Rephrase with concrete scene-grounded sensory detail or character voice.",
              reviewer: "solo",
            })
          }
          for (const warn of diag.hygieneWarnings) {
            allFindings.push({
              severity: "S2",
              category: "format",
              location: filePath,
              evidence: warn,
              issue: warn,
              fix: "Remove writing-meta terminology or malformed formatting from chapter prose.",
              reviewer: "solo",
            })
          }
        }
      }
    }

    // Deduplicate identical (category, location, issue) findings keeping highest severity
    const severityRank: Record<ReviewSeverity, number> = { S1: 4, S2: 3, S3: 2, S4: 1 }
    const dedupMap = new Map<string, ReviewFinding>()
    for (const f of allFindings) {
      const key = `${f.category}::${f.location}::${f.issue}`
      const prev = dedupMap.get(key)
      if (!prev || severityRank[f.severity] > severityRank[prev.severity]) {
        dedupMap.set(key, f)
      }
    }

    const deduped = [...dedupMap.values()].sort(
      (a, b) => severityRank[b.severity] - severityRank[a.severity],
    )

    const counts: Record<ReviewSeverity, number> = { S1: 0, S2: 0, S3: 0, S4: 0 }
    for (const f of deduped) {
      counts[f.severity] += 1
    }

    const verdict: ReviewReport["verdict"] =
      counts.S1 > 0 ? "REJECT" : counts.S2 > 0 ? "CONCERNS" : "APPROVE"

    return {
      requestedMode: options.mode,
      actualMode,
      degradedReason,
      verdict,
      reviewersInvoked,
      findings: deduped,
      countsBySeverity: counts,
    }
  }

  /**
   * Performs deterministic expression/craft/hygiene diagnostics for 3-layer deslopping.
   */
  diagnoseDeslopSignals(filePath: string): DeslopDiagnosis {
    const content = fs.readFileSync(filePath, "utf-8")
    const lines = content.split(/\r?\n/)
    const expressionSignals: Array<{ line: number; rule: string; excerpt: string }> = []

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      for (const sig of AI_EXPRESSION_SIGNALS) {
        if (sig.regex.test(line)) {
          expressionSignals.push({
            line: i + 1,
            rule: sig.rule,
            excerpt: line.trim().slice(0, 80),
          })
        }
      }
    }

    const craftSignals: string[] = []
    const nonEmptyParagraphs = lines.filter((l) => l.trim() && !l.startsWith("#"))
    const longWallParagraphs = nonEmptyParagraphs.filter((l) => l.trim().length > 260)
    if (longWallParagraphs.length > 0) {
      craftSignals.push(
        `Found ${longWallParagraphs.length} dense paragraph(s) exceeding 260 chars; break by dramatic beat for vertical readability.`,
      )
    }

    const cleanResult = this.cleaner.clean(content, { mode: "write" })

    return {
      filePath,
      charCount: countChineseProseChars(content),
      expressionSignals,
      craftSignals,
      hygieneWarnings: cleanResult.hygieneWarnings,
    }
  }

  /**
   * Commits an externally edited chapter file snapshot via `@opentrope/story-state`.
   */
  async commitExistingChapter(chapterNumber: number, chapterTitle: string, filePath: string): Promise<{
    snapshotId: string
  } | null> {
    if (!this.storyState) return null
    const prose = fs.readFileSync(filePath, "utf-8")
    return this.storyState.commitChapterSnapshot({
      chapterNumber,
      chapterTitle,
      filePath,
      prose,
    })
  }
}
