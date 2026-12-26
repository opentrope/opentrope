import { describe, expect, test } from "bun:test"
import type { ManuscriptDiagnosticDto, StoryTreeEntryDto } from "@opencode/client/opentrope"
import {
  applyExternalDiskChange,
  applyLocalEdit,
  applySaveConflict,
  applySaveSuccess,
  buildLineSeverityIndex,
  buildPolishPrompt,
  collectEditableManuscriptFiles,
  computeLineSelectionRange,
  computeLiveManuscriptStats,
  createLoadedBuffer,
  formatHistoryTimestamp,
  groupDiagnosticsBySource,
  isCardAssetPath,
  isChapterFilePath,
  isLorebookAssetPath,
  isManuscriptEditablePath,
  isOutlineFilePath,
  draftCacheKey,
  resolveConflictReloadFromDisk,
} from "../src/story/chapter-editor-state"

describe("story chapter editor live wordcount and path classifiers", () => {
  test("computes CJK characters, English words, total non-whitespace chars, and line count", () => {
    const sample = "# 第一章 玻璃高塔\r\n\r\n林越望向远处的 Glass Citadel，低声说：\"Don't look back.\"\n第二段继续推进。"
    const stats = computeLiveManuscriptStats(sample)

    expect(stats.cjkChars).toBe(24)
    expect(stats.enWords).toBe(5)
    expect(stats.lineCount).toBe(4)
    expect(stats.totalChars).toBe(sample.replace(/\r\n/g, "\n").replace(/\s+/g, "").length)
  })

  test("handles empty string gracefully", () => {
    expect(computeLiveManuscriptStats("")).toEqual({
      cjkChars: 0,
      enWords: 0,
      totalChars: 0,
      lineCount: 0,
    })
  })

  test("classifies editable chapters, outlines, cards, and lorebooks accurately", () => {
    expect(isChapterFilePath("正文/第001章_初遇.md")).toBe(true)
    expect(isChapterFilePath("正文.md")).toBe(true)
    expect(isChapterFilePath("大纲/大纲.md")).toBe(false)

    expect(isOutlineFilePath("大纲/细纲_第001章.md")).toBe(true)
    expect(isOutlineFilePath("小节大纲.md")).toBe(true)
    expect(isOutlineFilePath("正文/第001章.md")).toBe(false)

    expect(isManuscriptEditablePath("正文/第002章.md")).toBe(true)
    expect(isManuscriptEditablePath("大纲/卷纲_第一卷.md")).toBe(true)
    expect(isManuscriptEditablePath("设定/角色卡/aria.card.json")).toBe(false)

    expect(isCardAssetPath("设定/角色卡/aria.card.json")).toBe(true)
    expect(isLorebookAssetPath("设定/世界书/magic.lorebook.json")).toBe(true)
    expect(draftCacheKey("/book", "正文\\第001章.md")).toBe("/book::正文/第001章.md")
  })

  test("collects editable chapters and outlines recursively from StoryTreeEntryDto roots", () => {
    const roots: readonly StoryTreeEntryDto[] = [
      {
        id: "dir-chapters",
        name: "正文",
        title: "正文",
        relativePath: "正文",
        absolutePath: "/book/正文",
        kind: "directory",
        category: "chapters_root",
        badge: "dir",
        depth: 0,
        children: [
          {
            id: "ch-1",
            name: "第001章.md",
            title: "第一章 启程",
            relativePath: "正文/第001章.md",
            absolutePath: "/book/正文/第001章.md",
            kind: "file",
            category: "chapter",
            badge: "markdown",
            depth: 1,
            charCount: 3200,
          },
        ],
      },
      {
        id: "dir-outlines",
        name: "大纲",
        title: "大纲",
        relativePath: "大纲",
        absolutePath: "/book/大纲",
        kind: "directory",
        category: "outline_root",
        badge: "dir",
        depth: 0,
        children: [
          {
            id: "out-1",
            name: "细纲_第001章.md",
            title: "第1章细纲",
            relativePath: "大纲/细纲_第001章.md",
            absolutePath: "/book/大纲/细纲_第001章.md",
            kind: "file",
            category: "outline_chapter",
            badge: "markdown",
            depth: 1,
          },
        ],
      },
      {
        id: "card-1",
        name: "aria.card.json",
        title: "Aria",
        relativePath: "设定/角色卡/aria.card.json",
        absolutePath: "/book/设定/角色卡/aria.card.json",
        kind: "file",
        category: "settings_character",
        badge: "card",
        depth: 1,
      },
    ]

    expect(collectEditableManuscriptFiles(roots)).toEqual([
      { relativePath: "正文/第001章.md", title: "第一章 启程", group: "chapter", charCount: 3200 },
      { relativePath: "大纲/细纲_第001章.md", title: "第1章细纲", group: "outline", charCount: undefined },
    ])
  })
})

describe("story chapter editor conflict state transitions", () => {
  test("silently reloads clean buffer on external disk update and skips unchanged sha", () => {
    const initial = createLoadedBuffer("正文/第001章.md", "旧内容", "sha-1")

    const unchanged = applyExternalDiskChange(initial, {
      content: "旧内容",
      sha256: "sha-1",
      mtimeMs: 1000,
    })

    expect(unchanged.action).toBe("unchanged")
    expect(unchanged.buffer).toBe(initial)

    const reloaded = applyExternalDiskChange(initial, {
      content: "代理写入的新内容",
      sha256: "sha-2",
      mtimeMs: 2000,
    })

    expect(reloaded.action).toBe("reloaded")
    expect(reloaded.buffer.dirty).toBe(false)
    expect(reloaded.buffer.content).toBe("代理写入的新内容")
    expect(reloaded.buffer.baseSha256).toBe("sha-2")
    expect(reloaded.buffer.conflict).toBeUndefined()
  })

  test("preserves dirty local draft and attaches conflict banner on external change or save conflict", () => {
    const initial = createLoadedBuffer("正文/第001章.md", "原文", "sha-1")
    const edited = applyLocalEdit(initial, "作者未保存草稿")

    expect(edited.dirty).toBe(true)

    const externalConflict = applyExternalDiskChange(edited, {
      content: "磁盘最新版本",
      sha256: "sha-2",
      mtimeMs: 3000,
    })

    expect(externalConflict.action).toBe("conflict")
    expect(externalConflict.buffer.content).toBe("作者未保存草稿")
    expect(externalConflict.buffer.dirty).toBe(true)
    expect(externalConflict.buffer.conflict).toEqual({
      diskContent: "磁盘最新版本",
      diskSha256: "sha-2",
      diskMtimeMs: 3000,
      reason: "external",
    })

    const saveConflict = applySaveConflict(edited, {
      currentSha256: "sha-3",
      currentMtimeMs: 4000,
      diskContent: "磁盘冲突版本",
    })

    expect(saveConflict.conflict?.reason).toBe("save_conflict")
    expect(saveConflict.conflict?.diskContent).toBe("磁盘冲突版本")

    const reloaded = resolveConflictReloadFromDisk(saveConflict)

    expect(reloaded.dirty).toBe(false)
    expect(reloaded.content).toBe("磁盘冲突版本")
    expect(reloaded.baseSha256).toBe("sha-3")
    expect(reloaded.conflict).toBeUndefined()

    const forceSaved = applySaveSuccess(saveConflict, { content: "作者未保存草稿", sha256: "sha-4" })

    expect(forceSaved.dirty).toBe(false)
    expect(forceSaved.baseSha256).toBe("sha-4")
    expect(forceSaved.conflict).toBeUndefined()
  })

  test("reverts dirty flag when local edit returns to saved content", () => {
    const initial = createLoadedBuffer("正文/第001章.md", "原文", "sha-1")
    const edited = applyLocalEdit(initial, "修改后")
    const reverted = applyLocalEdit(edited, "原文")

    expect(edited.dirty).toBe(true)
    expect(reverted.dirty).toBe(false)
  })
})

describe("story chapter editor line offsets, diagnostics, and polish prompt", () => {
  test("computes exact character offsets for click-to-jump with optional column and CRLF", () => {
    const text = "第一行\r\n第二行测试内容\r\n第三行"
    const line2 = computeLineSelectionRange(text, 2)

    expect(line2.line).toBe(2)
    expect(text.slice(line2.start, line2.end)).toBe("第二行测试内容")

    const line2Col4 = computeLineSelectionRange(text, 2, 4)

    expect(text.slice(line2Col4.start, line2Col4.end)).toBe("测试内容")

    const clamped = computeLineSelectionRange(text, 999)

    expect(clamped.line).toBe(3)
    expect(text.slice(clamped.start, clamped.end)).toBe("第三行")
  })

  test("groups diagnostics by source, ranks line severity, and builds EN/ZH polish prompts", () => {
    const diagnostics: readonly ManuscriptDiagnosticDto[] = [
      {
        id: "d1",
        source: "ai_patterns",
        severity: "warning",
        category: "cliche",
        ruleId: "not-only-but-also",
        message: "高频 AI 递进句式",
        line: 5,
        column: 3,
        excerpt: "不仅如此，空气仿佛凝固了。",
        suggestion: "改用具体动作替代抽象抒情。",
      },
      {
        id: "d2",
        source: "chapter_check",
        severity: "error",
        category: "punctuation",
        ruleId: "unmatched-quote",
        message: "存在未闭合引号",
        line: 5,
        column: 1,
      },
      {
        id: "d3",
        source: "chapter_check",
        severity: "info",
        category: "rhythm",
        ruleId: "long-paragraph",
        message: "段落偏长，建议拆分",
        line: 12,
      },
    ]

    const grouped = groupDiagnosticsBySource(diagnostics)

    expect(grouped.aiPatterns.map((d) => d.id)).toEqual(["d1"])
    expect(grouped.chapterCheck.map((d) => d.id)).toEqual(["d2", "d3"])

    const severityIndex = buildLineSeverityIndex(diagnostics)

    expect(severityIndex.get(5)).toBe("error")
    expect(severityIndex.get(12)).toBe("info")

    const zhPrompt = buildPolishPrompt({
      locale: "zh",
      relativePath: "正文/第001章.md",
      diagnostics: [diagnostics[0]!, diagnostics[1]!],
    })

    expect(zhPrompt).toContain("正文/第001章.md")
    expect(zhPrompt).toContain("第 5 行")
    expect(zhPrompt).toContain("去 AI 味")
    expect(zhPrompt).toContain("不仅如此，空气仿佛凝固了。")
    expect(zhPrompt).toContain("改用具体动作替代抽象抒情。")

    const enPrompt = buildPolishPrompt({
      locale: "en",
      relativePath: "正文/第001章.md",
      diagnostics: [diagnostics[0]!],
    })

    expect(enPrompt).toContain("Line 5")
    expect(enPrompt).toContain("AI Pattern")
    expect(enPrompt).toContain("propose targeted revisions first")
    expect(buildPolishPrompt({ locale: "en", relativePath: "正文/第001章.md", diagnostics: [] })).toBe("")
  })

  test("formats valid and fallback history timestamps cleanly", () => {
    expect(formatHistoryTimestamp("2026-05-09T08:04:03.000Z")).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    expect(formatHistoryTimestamp("not-a-date")).toBe("not-a-date")
  })
})
