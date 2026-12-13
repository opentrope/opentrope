import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  createTavernCompatBridge,
  formatNarrativeWriterAutoSaveReport,
  parseChapterHeadingLine,
  parseChineseOrArabicNumber,
  persistNarrativeWriterDraft,
  resolveNextChapterNumberFromDisk,
  type PresetRegexScript,
} from "../src/index.ts"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe("narrative-writer chapter auto-save helper", () => {
  test("parses Arabic and Chinese chapter numbers and heading formats accurately", () => {
    expect(parseChineseOrArabicNumber("12")).toBe(12)
    expect(parseChineseOrArabicNumber("003")).toBe(3)
    expect(parseChineseOrArabicNumber("十二")).toBe(12)
    expect(parseChineseOrArabicNumber("二十")).toBe(20)
    expect(parseChineseOrArabicNumber("一百零三")).toBe(103)
    expect(parseChineseOrArabicNumber("两百一十五")).toBe(215)
    expect(parseChineseOrArabicNumber("0")).toBeNull()

    expect(parseChapterHeadingLine("## 第12章 风起青萍")).toEqual({
      chapterNumber: 12,
      chapterTitle: "风起青萍",
      hasMarkdownHeading: true,
    })
    expect(parseChapterHeadingLine("# 第3章：霜桥夜叩")).toEqual({
      chapterNumber: 3,
      chapterTitle: "霜桥夜叩",
      hasMarkdownHeading: true,
    })
    expect(parseChapterHeadingLine("第3章：夜雨青灯")).toEqual({
      chapterNumber: 3,
      chapterTitle: "夜雨青灯",
      hasMarkdownHeading: false,
    })
    expect(parseChapterHeadingLine("第003章 风起")).toEqual({
      chapterNumber: 3,
      chapterTitle: "风起",
      hasMarkdownHeading: false,
    })
    expect(parseChapterHeadingLine("第12章")).toEqual({
      chapterNumber: 12,
      chapterTitle: "",
      hasMarkdownHeading: false,
    })
    expect(parseChapterHeadingLine("## 第十二章 暗灯旧档")).toEqual({
      chapterNumber: 12,
      chapterTitle: "暗灯旧档",
      hasMarkdownHeading: true,
    })
    // Narrative sentence starting with 第3章 without heading separator must NOT match
    expect(parseChapterHeadingLine("第3章还没写完，他就已经推开了门。")).toBeNull()
  })

  test("falls back to 第001章.md on empty 正文/ and max+1 ignoring .history/", () => {
    const emptyBook = makeTempDir("opentrope-autosave-empty-")
    expect(resolveNextChapterNumberFromDisk(emptyBook)).toBe(1)

    const first = persistNarrativeWriterDraft({
      bookRoot: emptyBook,
      rawOutput: "风卷残叶掠过石阶，林尘缓缓按住了腰间长剑。",
    })
    expect(first.saved).toBe(true)
    if (!first.saved) throw new Error("expected saved")
    expect(first.chapterNumber).toBe(1)
    expect(first.chapterTitle).toBe("")
    expect(first.headingDetected).toBe(false)
    expect(first.relativePath).toBe("正文/第001章.md")
    expect(fs.readFileSync(first.outputPath, "utf-8")).toContain("## 第1章\n风卷残叶掠过石阶")

    // Seed chapter 4 + a misleading chapter 99 inside .history/
    fs.writeFileSync(path.join(emptyBook, "正文", "第004章_暗流.md"), "## 第4章 暗流\n旧文。\n", "utf-8")
    fs.mkdirSync(path.join(emptyBook, "正文", ".history"), { recursive: true })
    fs.writeFileSync(
      path.join(emptyBook, "正文", ".history", "第099章_旧稿.20261213-120000.md"),
      "## 第99章 旧稿\n",
      "utf-8",
    )

    expect(resolveNextChapterNumberFromDisk(emptyBook)).toBe(5)
    const next = persistNarrativeWriterDraft({
      bookRoot: emptyBook,
      rawOutput: "钟声在子夜敲响，长街尽头亮起一盏孤灯。",
    })
    expect(next.saved).toBe(true)
    if (!next.saved) throw new Error("expected saved")
    expect(next.chapterNumber).toBe(5)
    expect(next.relativePath).toBe("正文/第005章.md")
  })

  test("applies preset + card regex scripts and strips <think>, <UpdateVariable>, legacy status, and HTML blocks", () => {
    const bookDir = makeTempDir("opentrope-autosave-clean-")
    const presetRegexScripts: PresetRegexScript[] = [
      {
        id: "rx_preset",
        scriptName: "Strip preset watermark",
        findRegex: "/\\[PRESET_TAG\\]/g",
        replaceString: "",
        placement: [2],
        disabled: false,
      },
    ]
    const cardRegexScripts: PresetRegexScript[] = [
      {
        id: "rx_card",
        scriptName: "Strip card marker",
        findRegex: "/\\[CARD_TAG\\]/g",
        replaceString: "",
        placement: [2],
        disabled: false,
      },
    ]

    const rawOutput = [
      "<think>草稿内部推演，绝不能写入正文</think>",
      "<thinking>第二段思考过程</thinking>",
      "第3章：霜桥夜叩",
      "",
      "冷雾压在青石桥面，陆知秋收紧袖中铜钥。[PRESET_TAG]",
      "",
      "街角钟楼传来沉闷的报时声，沈青檐自檐下现身。[CARD_TAG]",
      "",
      '<UpdateVariable>[{"op":"replace","path":"/position/chapter","value":3}]</UpdateVariable>',
      '<div class="status-panel"><p>HP: 100</p></div>',
      "<script>alert('ui')</script>",
      "===【状态面板】===\n位置：青石桥\n===",
    ].join("\n")

    const result = persistNarrativeWriterDraft({
      bookRoot: bookDir,
      rawOutput,
      presetRegexScripts,
      cardRegexScripts,
      tavernCompat: createTavernCompatBridge(),
    })

    expect(result.saved).toBe(true)
    if (!result.saved) throw new Error("expected saved")
    expect(result.chapterNumber).toBe(3)
    expect(result.chapterTitle).toBe("霜桥夜叩")
    expect(result.relativePath).toBe("正文/第003章_霜桥夜叩.md")
    expect(result.charCount).toBeGreaterThan(20)

    const written = fs.readFileSync(result.outputPath, "utf-8")
    // Promoted bare heading without duplicating it
    expect(written.startsWith("## 第3章 霜桥夜叩\n")).toBe(true)
    expect(written.match(/第3章/g)?.length).toBe(1)
    expect(written).toContain("冷雾压在青石桥面")
    expect(written).toContain("沈青檐自檐下现身")
    expect(written).not.toContain("<think>")
    expect(written).not.toContain("<thinking>")
    expect(written).not.toContain("[PRESET_TAG]")
    expect(written).not.toContain("[CARD_TAG]")
    expect(written).not.toContain("UpdateVariable")
    expect(written).not.toContain("status-panel")
    expect(written).not.toContain("<script>")
    expect(written).not.toContain("状态面板")
  })

  test("backs up existing chapter draft to 正文/.history/ before overwriting without clobbering prior backups", () => {
    const bookDir = makeTempDir("opentrope-autosave-backup-")
    const fixedDate = new Date(2026, 11, 13, 18, 30, 45, 123)

    const draft1 = persistNarrativeWriterDraft({
      bookRoot: bookDir,
      rawOutput: "## 第12章 风起青萍\n\n第一版正文内容。",
      now: fixedDate,
    })
    expect(draft1.saved).toBe(true)
    if (!draft1.saved) throw new Error("expected saved")
    expect(draft1.backupPath).toBeUndefined()

    const draft2 = persistNarrativeWriterDraft({
      bookRoot: bookDir,
      rawOutput: "## 第12章 风起青萍\n\n第二版重写后的正文内容。",
      now: fixedDate,
    })
    expect(draft2.saved).toBe(true)
    if (!draft2.saved) throw new Error("expected saved")
    expect(draft2.relativePath).toBe("正文/第012章_风起青萍.md")
    expect(draft2.relativeBackupPath).toBe("正文/.history/第012章_风起青萍.20261213-183045.md")
    expect(fs.readFileSync(draft2.backupPath!, "utf-8")).toContain("第一版正文内容")
    expect(fs.readFileSync(draft2.outputPath, "utf-8")).toContain("第二版重写后的正文内容")

    // Third overwrite at the exact same millisecond allocates a unique backup path
    const draft3 = persistNarrativeWriterDraft({
      bookRoot: bookDir,
      rawOutput: "## 第12章 风起青萍\n\n第三版定稿内容。",
      now: fixedDate,
    })
    expect(draft3.saved).toBe(true)
    if (!draft3.saved) throw new Error("expected saved")
    expect(draft3.relativeBackupPath).toBe("正文/.history/第012章_风起青萍.20261213-183045-123.md")
    expect(fs.readFileSync(draft2.backupPath!, "utf-8")).toContain("第一版正文内容")
    expect(fs.readFileSync(draft3.backupPath!, "utf-8")).toContain("第二版重写后的正文内容")
    expect(fs.readFileSync(draft3.outputPath, "utf-8")).toContain("第三版定稿内容")

    const report = formatNarrativeWriterAutoSaveReport(draft3)
    expect(report).toContain("正文/第012章_风起青萍.md")
    expect(report).toContain("正文/.history/第012章_风起青萍.20261213-183045-123.md")
    expect(report).toContain(`${draft3.charCount} chars`)
  })

  test("does not write or clobber files when cleaned output is empty", () => {
    const bookDir = makeTempDir("opentrope-autosave-guard-")
    const existingPath = path.join(bookDir, "正文", "第001章.md")
    fs.mkdirSync(path.dirname(existingPath), { recursive: true })
    fs.writeFileSync(existingPath, "## 第1章\n保留已有章节。\n", "utf-8")

    const emptyAfterClean = persistNarrativeWriterDraft({
      bookRoot: bookDir,
      rawOutput: "<think>仅内部思考，无正文输出</think><UpdateVariable>{}</UpdateVariable>",
    })
    expect(emptyAfterClean.saved).toBe(false)
    if (emptyAfterClean.saved) throw new Error("expected not saved")
    expect(emptyAfterClean.reason).toBe("empty_after_cleaning")
    expect(fs.readFileSync(existingPath, "utf-8")).toBe("## 第1章\n保留已有章节。\n")
    expect(fs.existsSync(path.join(bookDir, "正文", ".history"))).toBe(false)
    expect(formatNarrativeWriterAutoSaveReport(emptyAfterClean)).toContain("Skipped saving")
  })
})
