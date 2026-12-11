/**
 * @opentrope/story-core — `plan` Mode Controller
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Manages book workspace initialization, setting files (`设定/`), character cards,
 * lorebooks, volume outlines, and chapter outlines (`大纲/`). Every filesystem
 * write is unconditionally checked through `PlanWriteGuard` so `正文/` remains
 * physically read-only during planning.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type { CharacterCardV3Document, LorebookDocument } from "../types.ts"
import { padChapterNumber, sanitizeFileSegment } from "../pipeline/stream-to-disk.ts"
import { PlanWriteGuard } from "./write-guard.ts"

export interface BookInitOptions {
  bookTitle: string
  genre: string
  platform: string
  coreTrope: string
  synopsis?: string
  styleNotes?: string
}

export interface ChapterOutlineInput {
  chapterNumber: number
  chapterTitle: string
  volumeNumber?: number
  coreEvent: string
  targetChars?: number
  targetEmotion?: string
  openingHook: string
  closingHook: string
  plotBeats: Array<{ beat: string; characters: string[]; outcome: string }>
  constraints?: string[]
}

export class PlanModeController {
  private readonly bookRoot: string
  private readonly guard: PlanWriteGuard

  constructor(bookRoot: string, guard?: PlanWriteGuard) {
    this.bookRoot = bookRoot
    this.guard = guard ?? new PlanWriteGuard(bookRoot)
  }

  /**
   * Scaffolds the standard OpenTrope long-form book directory tree and core planning files.
   */
  initializeBookWorkspace(options: BookInitOptions): {
    bookRoot: string
    createdFiles: string[]
  } {
    const dirs = [
      ".opentrope",
      "设定/角色",
      "设定/势力",
      "设定/世界观",
      "设定/预设",
      "大纲",
      "正文",
      "对标",
      "追踪/branches",
    ]
    for (const rel of dirs) {
      fs.mkdirSync(path.join(this.bookRoot, rel), { recursive: true })
    }

    const createdFiles: string[] = []

    const positioningPath = this.writePlanningFile(
      "设定/题材定位.md",
      [
        `# 题材定位：《${options.bookTitle}》`,
        "",
        "## 基本信息",
        `- 书名：${options.bookTitle}`,
        `- 题材类型：${options.genre}`,
        `- 目标平台：${options.platform}`,
        `- 核心梗：${options.coreTrope}`,
        "",
        "## 对标登记",
        "- 主对标书：无",
      ].join("\n") + "\n",
    )
    createdFiles.push(positioningPath)

    if (options.synopsis !== undefined) {
      createdFiles.push(
        this.writePlanningFile(
          "设定/全书梗概.md",
          `# 全书梗概：《${options.bookTitle}》\n\n${options.synopsis.trim()}\n`,
        ),
      )
    }

    const styleContent = options.styleNotes?.trim()
      ? `# 本书文风：《${options.bookTitle}》\n\n${options.styleNotes.trim()}\n`
      : `# 本书文风：《${options.bookTitle}》\n\n- 叙事视角：第三人称紧跟主角\n- 段落节奏：1–3 句自然成段，短对话快推\n- 禁词提醒：避免工程元词与空洞氛围堆砌\n`
    createdFiles.push(this.writePlanningFile("设定/预设/文风.md", styleContent))
    createdFiles.push(this.writePlanningFile("设定/文风.md", styleContent))

    return { bookRoot: this.bookRoot, createdFiles }
  }

  /**
   * Guarded write helper that strictly forbids mutations under `正文/`.
   */
  writePlanningFile(relativePath: string, content: string): string {
    const decision = this.guard.assertAllowed("plan", relativePath, "write")
    fs.mkdirSync(path.dirname(decision.resolvedPath), { recursive: true })
    fs.writeFileSync(decision.resolvedPath, content, "utf-8")
    return decision.resolvedPath
  }

  /**
   * Saves a CCv3 character card JSON + its derived readable Markdown profile under `设定/角色/`.
   */
  saveCharacterCard(card: CharacterCardV3Document): { cardPath: string; markdownPath: string } {
    const safeName = sanitizeFileSegment(card.data.name) || "unnamed_character"
    const cardPath = this.writePlanningFile(
      `设定/角色/${safeName}.card.json`,
      `${JSON.stringify(card, null, 2)}\n`,
    )
    const mdLines = [
      `# 角色档案：${card.data.name}`,
      "",
      "## 外观与背景设定",
      card.data.description || "（待补充）",
      "",
      "## 性格特征",
      card.data.personality || "（待补充）",
      "",
      "## 登场情境",
      card.data.scenario || "（待补充）",
    ]
    if (card.data.extensions?.opentrope?.characterArc) {
      mdLines.push("", "## 人物弧线", card.data.extensions.opentrope.characterArc)
    }
    const markdownPath = this.writePlanningFile(
      `设定/角色/${safeName}.md`,
      `${mdLines.join("\n")}\n`,
    )
    return { cardPath, markdownPath }
  }

  /**
   * Saves a Lorebook JSON + derived Markdown summary under `设定/世界观/`.
   */
  saveLorebook(name: string, lorebook: LorebookDocument): {
    lorebookPath: string
    markdownPath: string
  } {
    const safeName = sanitizeFileSegment(name) || "核心体系"
    const lorebookPath = this.writePlanningFile(
      `设定/世界观/${safeName}.lorebook.json`,
      `${JSON.stringify(lorebook, null, 2)}\n`,
    )
    const entryBlocks = lorebook.entries.map((entry, idx) => {
      const title = entry.comment || entry.name || `条目 ${idx + 1}`
      const keys = entry.keys.length > 0 ? entry.keys.join("、") : "常驻"
      return `### ${title}\n- 触发词：${keys}\n- 排序权重：${entry.insertion_order}\n\n${entry.content}`
    })
    const markdownPath = this.writePlanningFile(
      `设定/世界观/${safeName}.md`,
      `# 世界观设定：${lorebook.name || name}\n\n${entryBlocks.join("\n\n")}\n`,
    )
    return { lorebookPath, markdownPath }
  }

  /**
   * Saves a structured chapter outline blueprint at `大纲/细纲_第XXX章.md`.
   */
  writeChapterOutline(input: ChapterOutlineInput): string {
    const padded = padChapterNumber(input.chapterNumber)
    const beatsTable = [
      "| 序号 | 关键情节点 | 涉及人物 | 局面结果 |",
      "|---|---|---|---|",
      ...input.plotBeats.map(
        (b, idx) => `| ${idx + 1} | ${b.beat} | ${b.characters.join("、")} | ${b.outcome} |`,
      ),
    ].join("\n")

    const lines = [
      `# 第${input.chapterNumber}章细纲：${input.chapterTitle}`,
      "",
      `- 核心事件：${input.coreEvent}`,
      `- 字数目标：${input.targetChars ?? 2500}`,
      `- 所属卷：第${input.volumeNumber ?? 1}卷`,
      `- 目标情绪：${input.targetEmotion ?? "张力递进"}`,
      `- 章首钩子：${input.openingHook}`,
      `- 章尾钩子：${input.closingHook}`,
      "",
      "## 情节细化",
      beatsTable,
    ]
    if (input.constraints && input.constraints.length > 0) {
      lines.push("", "## 约束边界", ...input.constraints.map((c) => `- ${c}`))
    }

    return this.writePlanningFile(`大纲/细纲_第${padded}章.md`, `${lines.join("\n")}\n`)
  }
}
