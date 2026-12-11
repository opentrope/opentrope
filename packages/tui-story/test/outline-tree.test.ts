// OpenTrope — @opentrope/tui-story tests: Outline, Setting & Chapter Tree Scanner
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import {
  countStoryCharacters,
  createOutlineTreeController,
  isStoryWorkspace,
  parseChineseNumeral,
  parseNaturalOrder,
  scanStoryWorkspace,
} from "../src/outline-tree"
import type { PrimaryMode } from "../src/types"

const createdDirs: string[] = []

function makeTempStoryWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-story-tree-"))
  createdDirs.push(dir)

  const write = (rel: string, content: string) => {
    const full = path.join(dir, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content, "utf8")
  }

  write(".opentrope/config.json", "{}")
  write("设定/题材定位.md", "# 仙侠悬疑")
  write("设定/主角.card.json", '{"spec":"chara_card_v3","data":{"name":"林尘"}}')
  write("设定/角色/林尘.card.json", '{"spec":"chara_card_v3","data":{"name":"林尘"}}')
  write("设定/角色/苏婉.md", "# 苏婉")
  write("设定/势力/青云宗.md", "# 青云宗")
  write("设定/世界观/灵气体系.lorebook.json", '{"entries":{}}')
  write("设定/文风/冷峻克制.md", "# 文风锚点")
  write("设定/预设/默认写作预设.preset.json", '{"prompts":[]}')

  write("大纲/大纲.md", "# 全书总纲")
  write("大纲/卷纲_第十卷_终局.md", "# 第十卷")
  write("大纲/卷纲_第二卷_风云.md", "# 第二卷")
  write("大纲/卷纲_第一卷_初鸣.md", "# 第一卷")
  write("大纲/细纲_第002章.md", "# 第2章细纲")
  write("大纲/细纲_第001章.md", "# 第1章细纲")

  write(
    "正文/第010章_决战.md",
    "# 第十章 决战\n\n山巅风雪骤停，双剑齐鸣。\n\n===【状态面板】===\n气血：90\n==================",
  )
  write("正文/第002章_暗流.md", "# 第二章 暗流\n\n夜色沉沉，檐下灯火忽明忽暗。")
  write(
    "正文/第001章_初入青云.md",
    "# 第一章 初入青云\n\n少年背负断剑，一步步踏上青石长阶。<iframe title='忽略'></iframe>",
  )

  return dir
}

afterEach(() => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe("outline-tree: workspace scanning, natural sorting, character counting, and plan lock", () => {
  test("parses Chinese and Arabic natural order numbers accurately", () => {
    expect(parseChineseNumeral("十二")).toBe(12)
    expect(parseChineseNumeral("二百零三")).toBe(203)
    expect(parseNaturalOrder("第001章_初入.md")).toBe(1)
    expect(parseNaturalOrder("卷纲_第十卷.md")).toBe(10)
    expect(parseNaturalOrder("卷纲_第二卷.md")).toBe(2)
  })

  test("counts literary characters excluding markdown markup and HTML/status noise", () => {
    const sample = [
      "# 第一章 初见",
      "",
      "**林尘**推门而入，目光如电。",
      "",
      "===【状态栏】===",
      "生命：100",
      "================",
      "<script>alert(1)</script>",
    ].join("\n")

    const counted = countStoryCharacters(sample)
    // "第一章初见" (5) + "林尘推门而入，目光如电。" (12) = 17
    expect(counted.literaryChars).toBe(17)
    expect(counted.paragraphs).toBe(2)
  })

  test("scans 设定/大纲/正文 tree from disk with accurate counts and narrative ordering", () => {
    const dir = makeTempStoryWorkspace()
    expect(isStoryWorkspace(dir)).toBe(true)

    const nonStoryDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-plain-code-"))
    createdDirs.push(nonStoryDir)
    expect(isStoryWorkspace(nonStoryDir)).toBe(false)

    const { roots, summary } = scanStoryWorkspace(dir)
    expect(summary.isStoryProject).toBe(true)
    expect(summary.characterCount).toBe(3)
    expect(summary.factionCount).toBe(1)
    expect(summary.worldCount).toBe(1)
    expect(summary.styleCount).toBe(1)
    expect(summary.volumeCount).toBe(3)
    expect(summary.chapterOutlineCount).toBe(2)
    expect(summary.chapterCount).toBe(3)
    expect(summary.totalChapterChars).toBeGreaterThan(30)

    const outlineRoot = roots.find((r) => r.id === "大纲")!
    expect(outlineRoot.children?.map((c) => c.name)).toEqual([
      "大纲.md",
      "卷纲_第一卷_初鸣.md",
      "卷纲_第二卷_风云.md",
      "卷纲_第十卷_终局.md",
      "细纲_第001章.md",
      "细纲_第002章.md",
    ])

    const chapterRoot = roots.find((r) => r.id === "正文")!
    expect(chapterRoot.children?.map((c) => c.name)).toEqual([
      "第001章_初入青云.md",
      "第002章_暗流.md",
      "第010章_决战.md",
    ])
    // Ensure HTML iframe & status panel were excluded from chapter character count
    expect(chapterRoot.children?.[0].charCount).toBe(24)
    expect(chapterRoot.children?.[2].charCount).toBe(17)
  })

  test("reflects plan-mode read-only locks on 正文/ and supports filtering & selection", () => {
    const dir = makeTempStoryWorkspace()
    createRoot((dispose) => {
      try {
        const [mode, setMode] = createSignal<PrimaryMode>("plan")
        const selectedFiles: string[] = []
        const ctrl = createOutlineTreeController({
          rootDir: dir,
          mode,
          onSelectFile: (entry) => selectedFiles.push(entry.relativePath),
        })

        const chapterRowInPlan = ctrl.rows().find((r) => r.entry.relativePath === "正文/第001章_初入青云.md")
        expect(chapterRowInPlan?.readOnlyLocked).toBe(true)

        setMode("write")
        const chapterRowInWrite = ctrl.rows().find((r) => r.entry.relativePath === "正文/第001章_初入青云.md")
        expect(chapterRowInWrite?.readOnlyLocked).toBe(false)

        ctrl.setCategoryFilter("chapters")
        expect(ctrl.rows().every((r) => r.entry.category === "chapters_root" || r.entry.category === "chapter")).toBe(
          true,
        )

        ctrl.moveSelection(1) // select 第001章
        ctrl.activateSelected()
        expect(selectedFiles).toEqual(["正文/第001章_初入青云.md"])
      } finally {
        dispose()
      }
    })
  })
})
