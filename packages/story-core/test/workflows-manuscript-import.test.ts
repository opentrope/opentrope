/**
 * Unit tests for `opentrope import-manuscript`:
 * - Chapter splitting: Arabic `第N章`, Chinese numerals (`一`..`一百二十三`, `两`, `零`),
 *   Markdown `#`/`##` headings (ignoring fenced code blocks), custom `--split-regex`,
 *   single-chapter fallback, UTF-8 BOM & CRLF normalization.
 * - Directory input natural filename sorting (`ch2.txt` < `ch10.txt`, `第2章.md` < `第10章.md`).
 * - Long-mode workspace auto-init, `正文/第XXX章_标题.md` output, per-chapter SQLite snapshots.
 * - `--deterministic` skipping LLM & graceful fallback when LLM returns malformed JSON.
 * - `@story-import` skill overlay guidance for `opentrope import-manuscript`.
 */

import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { MAIN_BRANCH_ID, StoryStateStore } from "@opentrope/story-state"
import {
  TemplateLoader,
  compareNaturalFilenames,
  importManuscript,
  splitManuscriptText,
} from "../src/index.ts"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("Manuscript splitting & natural filename sorting", () => {
  test("splits Arabic and Chinese numerals (including 十, 十一, 二十三, 一百零五, 两百, 一百二十三) with BOM and CRLF", () => {
    const raw =
      "\uFEFF# 苍梧剑途\r\n\r\n" +
      "第一章 初入山门\r\n清晨雾气笼罩山道。\r\n\r\n" +
      "第2章：剑阁试锋\r\n木剑相击之声回荡广场。\r\n\r\n" +
      "第十章、灵脉异动\r\n地底传来隐约龙吟。\r\n\r\n" +
      "第十一章 暗夜追踪\r\n雨滴落在青瓦上。\r\n\r\n" +
      "第二十三章 残图现世\r\n半卷古图指向北闸。\r\n\r\n" +
      "第一百零五章 霜夜渡河\r\n寒风卷起苇叶。\r\n\r\n" +
      "第一百二十三章 孤城对峙\r\n城楼火把连成一线。\r\n\r\n" +
      "第两百章 终局伏笔\r\n钟声九响，风云再起。\r\n"

    const res = splitManuscriptText(raw)
    expect(res.matchedRule).toBe("chinese_chapter")
    expect(res.inferredTitle).toBe("苍梧剑途")
    expect(res.chapters.map((c) => [c.chapterNumber, c.chapterTitle])).toEqual([
      [1, "初入山门"],
      [2, "剑阁试锋"],
      [10, "灵脉异动"],
      [11, "暗夜追踪"],
      [23, "残图现世"],
      [105, "霜夜渡河"],
      [123, "孤城对峙"],
      [200, "终局伏笔"],
    ])
    expect(res.chapters[0].body).toBe("清晨雾气笼罩山道。")
    expect(res.chapters[7].body).toBe("钟声九响，风云再起。")
  })

  test("splits Markdown # / ## headings while ignoring headings inside fenced code blocks", () => {
    const md = [
      "# 雾都档案",
      "",
      "## 序幕：失踪的钟表匠",
      "雾气弥漫在码头尽头。",
      "```markdown",
      "# 代码块里的伪标题不应触发分章",
      "## 同样不应触发",
      "```",
      "钟声再次敲响。",
      "",
      "## 暗账线索",
      "账本夹层里掉出一枚铜钥。",
    ].join("\n")

    const res = splitManuscriptText(md)
    expect(res.matchedRule).toBe("markdown_heading")
    expect(res.inferredTitle).toBe("雾都档案")
    expect(res.chapters).toHaveLength(2)
    expect(res.chapters[0].chapterNumber).toBe(1)
    expect(res.chapters[0].chapterTitle).toBe("序幕：失踪的钟表匠")
    expect(res.chapters[0].body).toContain("# 代码块里的伪标题不应触发分章")
    expect(res.chapters[1].chapterNumber).toBe(2)
    expect(res.chapters[1].chapterTitle).toBe("暗账线索")
  })

  test("supports custom --split-regex and rejects invalid regex clearly", () => {
    const raw = [
      "=== Episode 1: Rain ===",
      "First scene under neon rain.",
      "=== Episode 2: Vault ===",
      "Second scene inside the vault.",
    ].join("\n")

    const res = splitManuscriptText(raw, { splitRegex: "^===\\s*Episode\\s+(\\d+):\\s*(.+?)\\s*===$" })
    expect(res.matchedRule).toBe("custom_regex")
    expect(res.chapters.map((c) => [c.chapterNumber, c.chapterTitle])).toEqual([
      [1, "Rain"],
      [2, "Vault"],
    ])
    expect(res.chapters[0].body).toBe("First scene under neon rain.")
    expect(res.chapters[1].body).toBe("Second scene inside the vault.")

    expect(() => splitManuscriptText(raw, { splitRegex: "[unclosed(" })).toThrow(/Invalid --split-regex/i)
  })

  test("falls back cleanly to a single chapter when no headings match", () => {
    const res = splitManuscriptText("一段没有任何章节标题的纯文本小说草稿。", { fallbackTitle: "未分章草稿" })
    expect(res.matchedRule).toBe("single_fallback")
    expect(res.chapters).toHaveLength(1)
    expect(res.chapters[0].chapterNumber).toBe(1)
    expect(res.chapters[0].chapterTitle).toBe("未分章草稿")
    expect(res.chapters[0].body).toBe("一段没有任何章节标题的纯文本小说草稿。")
  })

  test("sorts directory filenames in natural order for both ASCII and Chinese numerals", () => {
    expect(["ch10.txt", "ch2.txt", "ch1.txt"].sort(compareNaturalFilenames)).toEqual(["ch1.txt", "ch2.txt", "ch10.txt"])
    expect(["第10章.md", "第2章.md", "第1章.md"].sort(compareNaturalFilenames)).toEqual([
      "第1章.md",
      "第2章.md",
      "第10章.md",
    ])
    expect(["第十章.txt", "第二章.txt", "第一章.txt"].sort(compareNaturalFilenames)).toEqual([
      "第一章.txt",
      "第二章.txt",
      "第十章.txt",
    ])
  })
})

describe("importManuscript workspace auto-init, directory import, snapshots, and deterministic mode", () => {
  test("imports directory of chapter files in natural order, auto-initializes long workspace, and commits chapter snapshots", async () => {
    const srcDir = makeTempDir("ms-dir-src-")
    const workspaceDir = makeTempDir("ms-dir-ws-")

    // Unsorted filenames including hidden/non-text files that must be ignored
    fs.writeFileSync(path.join(srcDir, "ch10.txt"), "第十段正文：终局对决。")
    fs.writeFileSync(path.join(srcDir, "ch2.txt"), "第二段正文：雨夜交锋。")
    fs.writeFileSync(path.join(srcDir, "ch1.txt"), "第一段正文：初到云州。")
    fs.writeFileSync(path.join(srcDir, ".hidden.txt"), "应被忽略")
    fs.writeFileSync(path.join(srcDir, "notes.json"), '{"ignore":true}')

    let llmCalled = false
    const result = await importManuscript({
      sourcePath: srcDir,
      targetDir: workspaceDir,
      title: "云州卷",
      protagonistName: "陆知秋",
      deterministic: true,
      chapterExtractor: async () => {
        llmCalled = true
        return "{}"
      },
      resolvedModel: "mock/logistics",
    })

    expect(llmCalled).toBe(false)
    expect(result.usedLlm).toBe(false)
    expect(result.resolvedModel).toBeUndefined()
    expect(result.reverseEngineered).toBe(false)
    expect(result.initializedWorkspace).toBe(true)
    expect(result.sourceKind).toBe("directory")
    expect(result.chapters).toHaveLength(3)

    // Natural order: ch1 -> ch2 -> ch10
    expect(result.chapters.map((c) => c.chapterTitle)).toEqual(["ch1", "ch2", "ch10"])
    expect(result.chapters.map((c) => c.relativePath)).toEqual([
      "正文/第001章_ch1.md",
      "正文/第002章_ch2.md",
      "正文/第003章_ch10.md",
    ])
    expect(fs.readFileSync(result.chapters[0].filePath, "utf-8")).toContain("第一段正文")
    expect(fs.readFileSync(result.chapters[1].filePath, "utf-8")).toContain("第二段正文")
    expect(fs.readFileSync(result.chapters[2].filePath, "utf-8")).toContain("第十段正文")

    // Long workspace scaffold + per-chapter SQLite snapshots
    expect(fs.existsSync(path.join(workspaceDir, "opentrope.json"))).toBe(true)
    expect(fs.existsSync(path.join(workspaceDir, "追踪", "state.db"))).toBe(true)
    expect(fs.existsSync(path.join(workspaceDir, "追踪", "variables.current.json"))).toBe(true)

    const store = new StoryStateStore({ projectRoot: workspaceDir, autoSyncFiles: false })
    const chapterSnaps = store
      .getBranchTimeline(MAIN_BRANCH_ID)
      .filter((node) => node.kind === "chapter")
    expect(chapterSnaps).toHaveLength(3)
    expect(chapterSnaps.map((s) => s.chapterNumber)).toEqual([1, 2, 3])
    store.close()
  })

  test("preserves imported chapters and records warning when chapter-extractor returns malformed JSON", async () => {
    const srcFile = path.join(makeTempDir("ms-badllm-src-"), "draft.txt")
    const workspaceDir = makeTempDir("ms-badllm-ws-")
    fs.writeFileSync(srcFile, "第一章 初雪\n雪落青石阶。\n\n第二章 破晓\n晨钟唤醒长街。\n")

    const result = await importManuscript({
      sourcePath: srcFile,
      targetDir: workspaceDir,
      resolvedModel: "mock/logistics-bad",
      chapterExtractor: async () => "not valid json at all",
    })

    expect(result.usedLlm).toBe(true)
    expect(result.resolvedModel).toBe("mock/logistics-bad")
    expect(result.reverseEngineered).toBe(false)
    expect(result.chapters).toHaveLength(2)
    expect(result.warnings.length).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(result.chapters[0].filePath)).toBe(true)
    expect(fs.existsSync(result.chapters[1].filePath)).toBe(true)
  })

  test("@story-import skill overlay documents opentrope import-manuscript", () => {
    const loader = new TemplateLoader()
    const skill = loader.loadSkillTemplate("story-import")
    expect(skill.overlayApplied).toBe(true)
    expect(skill.content).toContain("opentrope import-manuscript")
    expect(skill.content).toContain("chapter-extractor")
    expect(skill.content).toContain("--deterministic")
  })
})
