/**
 * Comprehensive tests for W4 deliverables:
 * 1. Complete oh-story upstream/ + overlay/ port & TemplateLoader composition + listBuiltinSkillFiles()
 * 2. Upstream sync & overlay conflict detection (script/sync-oh-story.ts)
 * 3. Deterministic TS writing tools: outline-view, chapter-check, ai-patterns
 */

import { describe, expect, test } from "bun:test"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  AI_PATTERN_SIGNAL_INDEX,
  LONG_AI_PATTERN_PROFILE,
  PLATFORM_WORDCOUNT_BANDS,
  SHORT_AI_PATTERN_PROFILE,
  TemplateLoader,
  analyzeParagraphRhythm,
  checkAndNormalizePunctuation,
  checkChapterFile,
  checkChapterText,
  checkDiskIntegrity,
  countClosedPanels,
  countVisibleChars,
  detectAiPatterns,
  detectAiPatternsFile,
  detectDuplicateHeadings,
  evaluateWordcount,
  executeOutlineViewArgs,
  extractOutlineChapterSlice,
  formatAiPatternsSummaryLine,
  formatChapterCheckPlain,
  listBuiltinSkillFiles,
  listSkillDefinitions,
  listSubagentDefinitions,
  parseOutlineWordcountMetric,
  parseOutlineWordcountRange,
  parseOutlineWordcountTarget,
  parseVolumeOutline,
  verifyChapterOutlineContract,
  viewVolumeOutline,
} from "../src/index.ts"
import { syncOhStory } from "../../../script/sync-oh-story.ts"

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  try {
    return fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

describe("oh-story Upstream + Overlay Complete Port & TemplateLoader", () => {
  test("verifies verbatim upstream manifest, SHA-256 integrity, MIT license, all 38 long + 24 short genres, and zero dashboard files", () => {
    const loader = new TemplateLoader()
    expect(loader.hasUpstreamLayout()).toBe(true)

    const manifest = loader.getUpstreamManifest()
    expect(manifest).not.toBeNull()
    expect(manifest!.upstream.name).toBe("oh-story")
    expect(manifest!.upstream.repo).toBe("https://github.com/zenstory-ai/oh-story")
    expect(manifest!.upstream.license).toBe("MIT")
    expect(manifest!.upstream.version).toBe("0.14.0")
    expect(manifest!.upstream.commit).toBe("d1ee40d1a3eb52dc4afad89ec1a308d085031348")
    expect(manifest!.skillDirs.length).toBe(13)
    expect(manifest!.fileCount).toBe(Object.keys(manifest!.files).length)
    expect(manifest!.fileCount).toBeGreaterThanOrEqual(340)

    // Verify excluded ZenStory standalone dashboard & retired CDP-only files are NEVER vendored
    const upstreamFiles = Object.keys(manifest!.files)
    expect(upstreamFiles.some((f) => f.endsWith("dashboard-server.mjs"))).toBe(false)
    expect(upstreamFiles.some((f) => f.startsWith("story/assets/"))).toBe(false)
    expect(upstreamFiles.includes("story/references/dashboard-and-update.md")).toBe(false)
    expect(upstreamFiles.some((f) => f.startsWith("browser-cdp/"))).toBe(false)
    for (const retiredCdp of [
      "story-long-scan/scripts/fanqie-rank-scraper.js",
      "story-long-scan/scripts/jjwxc-rank-scraper.js",
      "story-long-scan/scripts/ciweimao-rank-scraper.js",
      "story-short-scan/scripts/cdp-utils.js",
      "story-short-scan/scripts/dz-browse-scraper.js",
      "story-short-scan/scripts/heiyan-booklist-scraper.js",
      "story-setup/references/zcode/commands/browser-cdp.md",
    ]) {
      expect(upstreamFiles.includes(retiredCdp)).toBe(false)
      expect(fs.existsSync(path.join(loader.getUpstreamRoot(), retiredCdp))).toBe(false)
    }
    expect(fs.existsSync(path.join(loader.getUpstreamRoot(), "browser-cdp"))).toBe(false)
    expect(fs.existsSync(path.join(loader.getUpstreamRoot(), "story", "scripts", "dashboard-server.mjs"))).toBe(false)
    expect(fs.existsSync(path.join(loader.getUpstreamRoot(), "story", "assets"))).toBe(false)
    // Pure-HTTP & aggregation scripts remain present and runnable
    for (const keptScript of [
      "story-long-scan/scripts/qidian-rank-scraper.js",
      "story-long-scan/scripts/qimao-rank-scraper.js",
      "story-long-scan/scripts/aggregate-rank.js",
      "story-long-scan/scripts/long_scan_utils.js",
      "story-short-scan/scripts/aggregate-rank.js",
    ]) {
      expect(upstreamFiles.includes(keptScript)).toBe(true)
    }

    // Verify upstream/LICENSE.MIT exists and every manifest file matches exact SHA-256 on disk
    expect(fs.existsSync(path.join(loader.getUpstreamRoot(), "LICENSE.MIT"))).toBe(true)
    for (const [relPath, meta] of Object.entries(manifest!.files)) {
      const absPath = path.join(loader.getUpstreamRoot(), relPath)
      expect(fs.existsSync(absPath)).toBe(true)
      const buf = fs.readFileSync(absPath)
      const actualHash = crypto.createHash("sha256").update(buf).digest("hex")
      expect(actualHash).toBe(meta.sha256)
      expect(buf.byteLength).toBe(meta.bytes)
    }

    // Verify full v0.14.0+ empirical genre catalog: 38 long + 24 short = 62 genre packs
    const catalog = loader.listAvailableTemplates()
    expect(catalog.agents.length).toBe(7)
    expect(catalog.skills.length).toBe(13)
    expect(catalog.longGenres.length).toBe(38)
    expect(catalog.shortGenres.length).toBe(24)
    expect(catalog.longGenres.length + catalog.shortGenres.length).toBe(62)
    expect(catalog.longGenres).toContain("都市脑洞系统.md")
    expect(catalog.longGenres).toContain("古言宅斗重生.md")
    expect(catalog.longGenres).toContain("刑侦探案悬疑.md")
    expect(catalog.longGenres).toContain("历史脑洞天幕.md")
    expect(catalog.longGenres).toContain("通用长篇.md")
    expect(catalog.shortGenres).toContain("追妻火葬场.md")
    expect(catalog.shortGenres).toContain("悬疑.md")
    expect(catalog.shortGenres).toContain("规则民俗怪谈.md")
    expect(catalog.shortGenres).toContain("男频历史架空.md")
    expect(catalog.shortGenres).toContain("通用短篇.md")

    // Load every single one of the 62 genre packs cleanly & verify fallback
    for (const genreFile of catalog.longGenres) {
      expect(loader.loadGenrePack("long", genreFile).content.length).toBeGreaterThan(300)
    }
    for (const genreFile of catalog.shortGenres) {
      expect(loader.loadGenrePack("short", genreFile).content.length).toBeGreaterThan(300)
    }
    expect(loader.loadGenrePack("long", "不存在的冷门题材").content).toContain("通用长篇")
    expect(loader.loadGenrePack("short", "不存在的短篇题材").content).toContain("通用短篇")
  })

  test("composes upstream + OpenTrope Tavern overlay cleanly without mutating upstream files", () => {
    const loader = new TemplateLoader()

    // Agents: upstream methodology + OpenTrope overlay
    for (const def of listSubagentDefinitions()) {
      const composed = loader.loadSubagentTemplate(def.name)
      const raw = loader.loadSubagentTemplate(def.name, { includeOverlay: false })
      expect(composed.overlayApplied).toBe(true)
      expect(raw.overlayApplied).toBe(false)
      expect(composed.content.length).toBeGreaterThan(raw.content.length)
      expect(composed.content).toContain(`name: ${def.name}`)
      expect(composed.content).toContain("<!-- opentrope-overlay:")
      expect(raw.content).not.toContain("<!-- opentrope-overlay:")
    }

    const writerTpl = loader.loadSubagentTemplate("narrative-writer")
    expect(writerTpl.content).toContain("细纲是唯一剧情蓝图")
    expect(writerTpl.content).toContain("Stream-to-Disk")

    const checkerTpl = loader.loadSubagentTemplate("consistency-checker")
    expect(checkerTpl.content).toContain("variables.current.json")
    expect(checkerTpl.content).toContain("严格豁免 Tavern 文风预设")

    const researcherTpl = loader.loadSubagentTemplate("story-researcher")
    expect(researcherTpl.content).toContain("tools.browser.*")
    expect(researcherTpl.content).toContain("websearch")
    expect(researcherTpl.content).toContain("fetch()")

    // References: all required manuals load + overlay applies where defined
    for (const refName of [
      "flow-opening-plan.md",
      "flow-outline.md",
      "flow-drafting.md",
      "flow-revision.md",
      "deslop-guide.md",
      "banned-words.md",
      "genre-readers.md",
      "agent-quality.md",
      "tracking-protocol.md",
    ]) {
      const ref = loader.loadReference(refName)
      expect(ref.content.length).toBeGreaterThan(300)
    }

    const draftingRef = loader.loadReference("flow-drafting.md")
    expect(draftingRef.overlayApplied).toBe(true)
    expect(draftingRef.content).toContain("Stream-to-Disk")

    const trackingRef = loader.loadReference("tracking-protocol.md")
    expect(trackingRef.overlayApplied).toBe(true)
    expect(trackingRef.content).toContain("@opentrope/story-state")

    // Path traversal guard
    expect(() => loader.loadRelative("../../package.json")).toThrow(/escapes template root/)
  })

  test("listBuiltinSkillFiles() exposes all 13 skills cleanly for runtime discovery", () => {
    const entries = listBuiltinSkillFiles()
    expect(entries.length).toBe(13)

    const ids = entries.map((e) => e.id).sort()
    const expectedIds = listSkillDefinitions()
      .map((s) => s.name)
      .sort()
    expect(ids).toEqual(expectedIds)

    for (const entry of entries) {
      expect(fs.existsSync(entry.filePath)).toBe(true)
      expect(path.basename(entry.filePath)).toBe("SKILL.md")
      expect(entry.overlayPath && fs.existsSync(entry.overlayPath)).toBe(true)
      expect(entry.description.length).toBeGreaterThan(5)
      expect(entry.content).toContain(`name: ${entry.name}`)
      expect(entry.content).toContain("OpenTrope 运行时与 Tavern 适配叠加层")
      expect(entry.body.startsWith("---")).toBe(false)
      expect(entry.attribution).toBe("oh-story-claudecode (MIT)")
    }

    const storySkill = entries.find((e) => e.id === "story")!
    expect(storySkill.content).toContain("dashboard-server.mjs")
    expect(storySkill.content).toContain("/workbench")
    expect(storySkill.content).toContain("Story Workbench")
    expect(storySkill.content).toContain("tools.browser.*")

    const longScanSkill = entries.find((e) => e.id === "story-long-scan")!
    expect(longScanSkill.content).toContain("tools.browser.tabs.open")
    expect(longScanSkill.content).toContain("--mode mobile")
    expect(longScanSkill.content).toContain("--source library")

    const shortScanSkill = entries.find((e) => e.id === "story-short-scan")!
    expect(shortScanSkill.content).toContain("tools.browser.tabs.open")
    expect(shortScanSkill.content).toContain("aggregate-rank.js")

    const shortWrite = entries.find((e) => e.id === "story-short-write")!
    expect(shortWrite.content).toContain("三单文件")
    expect(shortWrite.content).toContain("严禁创建")
    expect(shortWrite.content).toContain("24 套")

    const longAnalyze = entries.find((e) => e.id === "story-long-analyze")!
    expect(longAnalyze.content).toContain("extensions.opentrope.archetype")
    expect(longAnalyze.content).toContain("三层同轴诊断")

    const importSkill = entries.find((e) => e.id === "story-import")!
    expect(importSkill.content).toContain(".jsonl")
    expect(importSkill.content).toContain(".epub")
    expect(importSkill.content).toContain(".docx")
    expect(importSkill.content).toContain("GB18030")
    expect(importSkill.content).toContain("--append")

    const reviewSkill = entries.find((e) => e.id === "story-review")!
    expect(reviewSkill.content).toContain("3 位正交子代理")
    expect(reviewSkill.content).toContain("只诊不改")

    const deslopSkill = entries.find((e) => e.id === "story-deslop")!
    expect(deslopSkill.content).toContain("平静比喻腔")
    expect(deslopSkill.content).toContain("ai-patterns-long")
  })
})

describe("Upstream Sync & Overlay Conflict Detector (script/sync-oh-story.ts)", () => {
  test("detects added/modified/removed upstream files and flags conflicts on overlaid targets without mutating on dry-run", () => {
    withTempDir("opentrope-sync-test-", (tmp) => {
      const loader = new TemplateLoader()
      const targetRoot = path.join(tmp, "target")
      const mockUpstream = path.join(tmp, "mock-upstream")

      // Seed target with current upstream + overlay
      fs.cpSync(loader.getUpstreamRoot(), path.join(targetRoot, "upstream"), { recursive: true })
      fs.cpSync(loader.getOverlayRoot(), path.join(targetRoot, "overlay"), { recursive: true })

      // Seed mockUpstream identical to current upstream
      fs.cpSync(loader.getUpstreamRoot(), mockUpstream, { recursive: true })
      fs.rmSync(path.join(mockUpstream, "manifest.json"), { force: true })
      fs.rmSync(path.join(mockUpstream, "LICENSE.MIT"), { force: true })

      // 1. Clean dry-run: zero diffs, zero conflicts
      const cleanReport = syncOhStory({
        source: mockUpstream,
        targetRoot,
        dryRun: true,
        json: false,
        failOnConflict: true,
      })
      expect(cleanReport.added).toEqual([])
      expect(cleanReport.modified).toEqual([])
      expect(cleanReport.removed).toEqual([])
      expect(cleanReport.conflicts).toEqual([])
      expect(cleanReport.unchangedCount).toBeGreaterThanOrEqual(320)

      // 2. Introduce changes: modify overlaid skill, modify non-overlaid genre, remove overlaid agent, add new file,
      //    plus place excluded dashboard-server.mjs & story/assets/ files to verify sync filters them out.
      const overlaidSkillPath = path.join(mockUpstream, "story-long-write", "SKILL.md")
      fs.appendFileSync(overlaidSkillPath, "\n<!-- upstream simulated update -->\n", "utf-8")
      fs.appendFileSync(
        path.join(mockUpstream, "story-long-write", "references", "genre-styles", "悬疑灵异.md"),
        "\n<!-- genre tweak -->\n",
        "utf-8",
      )
      fs.rmSync(
        path.join(mockUpstream, "story-setup", "references", "templates", "agents", "narrative-writer.md"),
      )
      fs.mkdirSync(path.join(mockUpstream, "story", "references"), { recursive: true })
      fs.writeFileSync(path.join(mockUpstream, "story", "references", "new-upstream-doc.md"), "# New Doc\n", "utf-8")
      fs.writeFileSync(
        path.join(mockUpstream, "story", "references", "dashboard-and-update.md"),
        "# Excluded Dashboard Doc\n",
        "utf-8",
      )
      fs.mkdirSync(path.join(mockUpstream, "story", "scripts"), { recursive: true })
      fs.writeFileSync(
        path.join(mockUpstream, "story", "scripts", "dashboard-server.mjs"),
        "console.log('should never be synced')\n",
        "utf-8",
      )
      fs.mkdirSync(path.join(mockUpstream, "story", "assets"), { recursive: true })
      fs.writeFileSync(path.join(mockUpstream, "story", "assets", "index.html"), "<html></html>\n", "utf-8")
      fs.mkdirSync(path.join(mockUpstream, "browser-cdp"), { recursive: true })
      fs.writeFileSync(path.join(mockUpstream, "browser-cdp", "SKILL.md"), "---\nname: browser-cdp\n---\n", "utf-8")
      fs.mkdirSync(path.join(mockUpstream, "story-long-scan", "scripts"), { recursive: true })
      fs.writeFileSync(
        path.join(mockUpstream, "story-long-scan", "scripts", "fanqie-rank-scraper.js"),
        "// retired CDP scraper\n",
        "utf-8",
      )

      // Dry-run flags exact diff & 2 overlay conflicts without mutating disk
      const dryReport = syncOhStory({
        source: mockUpstream,
        targetRoot,
        dryRun: true,
        json: false,
        failOnConflict: false,
      })
      expect(dryReport.applied).toBe(false)
      expect(dryReport.added).toEqual(["story/references/new-upstream-doc.md"])
      expect(dryReport.modified).toEqual([
        "story-long-write/SKILL.md",
        "story-long-write/references/genre-styles/悬疑灵异.md",
      ])
      expect(dryReport.removed).toEqual(["story-setup/references/templates/agents/narrative-writer.md"])
      expect(dryReport.conflicts.length).toBe(2)
      expect(dryReport.conflicts.map((c) => `${c.changeType}:${c.upstreamPath}`).sort()).toEqual([
        "modified:story-long-write/SKILL.md",
        "removed:story-setup/references/templates/agents/narrative-writer.md",
      ])
      // Verify dry-run did not mutate target
      expect(fs.existsSync(path.join(targetRoot, "upstream", "story", "references", "new-upstream-doc.md"))).toBe(false)

      // 3. Apply sync updates upstream/ + manifest.json (and excludes dashboard artifacts)
      const appliedReport = syncOhStory({
        source: mockUpstream,
        targetRoot,
        dryRun: false,
        json: false,
        failOnConflict: false,
      })
      expect(appliedReport.applied).toBe(true)
      expect(fs.existsSync(path.join(targetRoot, "upstream", "story", "references", "new-upstream-doc.md"))).toBe(true)
      expect(fs.existsSync(path.join(targetRoot, "upstream", "story", "scripts", "dashboard-server.mjs"))).toBe(false)
      expect(fs.existsSync(path.join(targetRoot, "upstream", "story", "assets", "index.html"))).toBe(false)
      expect(fs.existsSync(path.join(targetRoot, "upstream", "story", "references", "dashboard-and-update.md"))).toBe(
        false,
      )
      expect(fs.existsSync(path.join(targetRoot, "upstream", "browser-cdp"))).toBe(false)
      expect(
        fs.existsSync(path.join(targetRoot, "upstream", "story-long-scan", "scripts", "fanqie-rank-scraper.js")),
      ).toBe(false)

      // Follow-up dry-run is now clean
      const afterReport = syncOhStory({
        source: mockUpstream,
        targetRoot,
        dryRun: true,
        json: false,
        failOnConflict: true,
      })
      expect(afterReport.added).toEqual([])
      expect(afterReport.modified).toEqual([])
      expect(afterReport.removed).toEqual([])
    })
  })
})

describe("Deterministic Tool 1: outline-view.ts (Segmented Volume Outline Reader)", () => {
  const SAMPLE_VOLUME = `# 第一卷 边城风云

卷前言：本卷主线聚焦主角从边城小卒杀入州府。

## 本卷核心约束 <!-- 全卷 -->
- 金手指冷却：每次动用需隔 12 时辰。
- ⊘ 旧设定：已作废的旧冷却规则。

## 剧情单元 L1-01：破庙立身 <!-- L1-01 -->
- 章节范围：第 1-5 章
- 这段让读者图什么：反杀贪官小吏，立住第一桶金。

### L1-01 细节补注
- 关键道具：缺口青铜印。

## 剧情单元 L1-02：盐场夜袭 <!-- L1-02 -->
- 章节范围：第 6-10 章
- 这段让读者图什么：端掉黑盐仓，夺回盐引。

## 剧情单元 L1-03：旧案已退役 <!-- L1-03 | 已退役 -->
- 章节范围：第 11-15 章
- 废案内容。

## 情绪弧线排班表 <!-- 全卷 -->
| 章 | 情绪 |
|---|---|
| 第 1 章 | 压抑起势 |
| 第 5 章 | 首次打脸 |
| 第 7 章 | 夜探反转 |
| 第 10 章 | 夺权大爽 |

\`\`\`markdown
## 代码块里的假标题不该被解析
\`\`\`
`

  test("supports --toc, --contract, --unit, --chapter (with arc slicing), --history, and --check --strict", () => {
    const parsed = parseVolumeOutline(SAMPLE_VOLUME)
    // Code fence heading must be ignored
    expect(parsed.sections.some((s) => s.title.includes("假标题"))).toBe(false)
    expect(parsed.sections.length).toBe(6)

    // --toc
    const tocRes = viewVolumeOutline(SAMPLE_VOLUME, { mode: "toc" })
    expect(tocRes.ok).toBe(true)
    expect(tocRes.toc?.length).toBe(6)
    expect(tocRes.content).toContain("L1-01")
    expect(tocRes.content).toContain("L1-03(退)")

    // --contract: ONLY permanent sections + preamble, retired line stripped
    const contractRes = viewVolumeOutline(SAMPLE_VOLUME, { mode: "contract" })
    expect(contractRes.ok).toBe(true)
    expect(contractRes.content).toContain("本卷核心约束")
    expect(contractRes.content).not.toContain("已作废的旧冷却规则")
    expect(contractRes.content).not.toContain("盐场夜袭")
    expect(contractRes.content).not.toContain("破庙立身")

    // --contract with includeHistory keeps retired line
    const historyContract = viewVolumeOutline(SAMPLE_VOLUME, { mode: "contract", includeHistory: true })
    expect(historyContract.content).toContain("已作废的旧冷却规则")

    // --chapter 7 resolves L1-02, includes permanent + L1-02, slices arc table to ch 6-10, omits L1-01
    const ch7Res = viewVolumeOutline(SAMPLE_VOLUME, { mode: "chapter", chapter: 7 })
    expect(ch7Res.ok).toBe(true)
    expect(ch7Res.resolvedUnit).toBe("L1-02")
    expect(ch7Res.chapterRange).toEqual([6, 10])
    expect(ch7Res.content).toContain("盐场夜袭")
    expect(ch7Res.content).toContain("第 7 章")
    expect(ch7Res.content).toContain("第 10 章")
    expect(ch7Res.content).not.toContain("第 1 章")
    expect(ch7Res.content).not.toContain("破庙立身")
    expect(ch7Res.content).not.toContain("缺口青铜印")

    // --unit L1-01 includes inherited child heading ### L1-01 细节补注
    const unit1Res = viewVolumeOutline(SAMPLE_VOLUME, { mode: "unit", unit: "L1-01" })
    expect(unit1Res.ok).toBe(true)
    expect(unit1Res.content).toContain("缺口青铜印")
    expect(unit1Res.content).not.toContain("盐场夜袭")

    // Out-of-range chapter refuses cleanly without silent degradation
    const missingCh = viewVolumeOutline(SAMPLE_VOLUME, { mode: "chapter", chapter: 99 })
    expect(missingCh.ok).toBe(false)
    expect(missingCh.exitCode).toBe(1)
    expect(missingCh.error).toContain("不静默降级")

    // --check vs --check --strict on undeclared legacy outline
    const legacyOutline = `## 卷前言\n内容\n\n## 第一段\n> 作用域：未知标签\n内容\n`
    const looseCheck = viewVolumeOutline(legacyOutline, { mode: "check", strict: false })
    expect(looseCheck.ok).toBe(false) // E2 on 未知标签
    expect(looseCheck.check!.warnings.some((w) => w.code === "W2")).toBe(true)
    expect(looseCheck.check!.problems.some((p) => p.code === "E2")).toBe(true)

    const strictCheck = viewVolumeOutline(legacyOutline, { mode: "check", strict: true })
    expect(strictCheck.ok).toBe(false)
    expect(strictCheck.check!.problems.some((p) => p.code === "E1")).toBe(true)

    // CLI args helper on disk file
    withTempDir("opentrope-outline-cli-", (tmp) => {
      const volPath = path.join(tmp, "卷纲_第1卷.md")
      fs.writeFileSync(volPath, SAMPLE_VOLUME, "utf-8")
      const cliCheck = executeOutlineViewArgs(["--check", "--strict", volPath])
      expect(cliCheck.ok).toBe(true)
      const cliCh = executeOutlineViewArgs(["--chapter", "7", volPath])
      expect(cliCh.ok).toBe(true)
      expect(cliCh.resolvedUnit).toBe("L1-02")
    })
  })

  test("verifies chapter outline contract (wordcount_core & check-outline-contract v0.14.0+ parity)", () => {
    const validOutline = [
      "## 细纲（第 3 章）",
      "",
      "### 第 3 章：夜查盐仓",
      "- 核心事件：陈安潜入官盐仓拿到假印契",
      "- 字数目标：约 2,300 字",
      "- 字数范围：2000-2600",
      "- 字数口径：visible_chars_v1",
      "- 属于哪段剧情：L1-01",
      "- 目标情绪：压抑提防 → 掌握反杀把柄后的冷硬痛快",
      "- 主角目标/关键选择：冒险留底账副本而不当场打草惊蛇",
      "- 章首钩子：更夫脚步停在门外三步",
      "- 爽点：反手偷换真假火漆印",
      "",
      "#### 这章怎么走",
      "- 起因：翻墙进院",
      "- 发展：撬开暗格",
      "- 转折：掌柜提前回仓",
      "- 高潮：借灯影掉包印契",
      "- 结尾：账册最后一页写着县令私章",
      "",
      "#### 情节安排",
      "- 主线推进：坐实盐税贪墨链条",
      "",
      "#### 人物关系和出场顺序",
      "- 陈安、盐仓管事",
      "",
      "#### 情节细化",
      "| # | 情节点 | 作用 |",
      "|---|---|---|",
      "| 1 | 摸进西侧账房 | 发现双份印模 |",
    ].join("\n")

    expect(parseOutlineWordcountTarget(validOutline)).toEqual({
      status: "ok",
      value: 2300,
      raw: ["约 2,300 字"],
    })
    expect(parseOutlineWordcountRange(validOutline)).toEqual({
      status: "ok",
      value: { min: 2000, max: 2600 },
      raw: ["2000-2600"],
    })
    expect(parseOutlineWordcountMetric(validOutline).ok).toBe(true)

    const passReport = verifyChapterOutlineContract(validOutline, { strict: true })
    expect(passReport.ok).toBe(true)
    expect(passReport.status).toBe("pass")
    expect(passReport.wordcount?.target).toBe(2300)

    // Hollow intent fields & bad metric trigger blocking failures
    const badOutline = [
      "### 第 4 章：空壳细纲",
      "- 目标情绪：[待补充]",
      "- 主角目标/关键选择：{填写选择}",
      "- 字数目标：2200 字",
      "- 字数口径：bad_metric",
    ].join("\n")
    const failReport = verifyChapterOutlineContract(badOutline)
    expect(failReport.ok).toBe(false)
    expect(failReport.hardFailures.map((c) => c.id).sort()).toEqual([
      "outline.intent-fields-substantive",
      "outline.wordcount-target",
    ])

    // Range outline chapter slice extraction
    const rangeOutline = [
      "## 第 1 章：起始",
      "- 字数目标：2200",
      "- 目标情绪：紧张到松气",
      "- 主角目标/关键选择：先稳住债主",
      "## 第 2 章：反击",
      "- 字数目标：2400",
      "- 目标情绪：压抑到爆发",
      "- 主角目标/关键选择：亮出旧契约",
    ].join("\n")
    const slice2 = extractOutlineChapterSlice(rangeOutline, 2)
    expect(slice2).toContain("反击")
    expect(slice2).not.toContain("起始")
    const rangeReport = verifyChapterOutlineContract(rangeOutline, { chapter: 2, fromRangeFile: true })
    expect(rangeReport.ok).toBe(true)
    expect(rangeReport.wordcount?.target).toBe(2400)
  })
})

describe("Deterministic Tool 2: chapter-check.ts (Wordcount, Punctuation, Headings, Rhythm, Disk Integrity)", () => {
  test("evaluates platform word count bands (番茄/七猫/起点/晋江/短篇) with visible_chars_v1", () => {
    expect(PLATFORM_WORDCOUNT_BANDS.番茄.min).toBe(2000)
    expect(PLATFORM_WORDCOUNT_BANDS.番茄.max).toBe(2500)
    expect(PLATFORM_WORDCOUNT_BANDS.七猫.max).toBe(2400)
    expect(PLATFORM_WORDCOUNT_BANDS.起点.min).toBe(2800)
    expect(PLATFORM_WORDCOUNT_BANDS.晋江.max).toBe(3500)

    const body2200 = `---\ntitle: test\n---\n\n## 第1章 开局\n\n${"陈安推开院门，账本拍在青石桌上，满院寂静。".repeat(100)}\n`
    expect(countVisibleChars(body2200)).toBe(2100)

    const fanqieEval = evaluateWordcount(body2200, { platform: "番茄" })
    expect(fanqieEval.status).toBe("internal_pass")
    expect(fanqieEval.bandSource).toBe("platform")

    const qidianEval = evaluateWordcount(body2200, { platform: "起点" })
    expect(qidianEval.status).toBe("under")

    const overBody = `## 第2章 超字\n\n${"他把银票一张张摊开摆在柜台上。".repeat(200)}\n`
    const overEval = evaluateWordcount(overBody, { platform: "七猫" })
    expect(overEval.status).toBe("over")
    expect(overEval.compression).not.toBeNull()
    expect(overEval.compression!.removeToUserBand.min).toBeGreaterThan(0)
  })

  test("detects & auto-fixes punctuation, detects duplicate headings, analyzes 竖屏网感, and verifies disk integrity", () => {
    const raw = [
      "## 第1章 债主上门",
      "第1章 债主上门",
      "“这笔账...你打算怎么算--”账房先生敲着算盘。",
      "---",
      "大概10--20两银子，少一文都不行。。。",
      "<!-- 去味:跳过 -->",
      "他冷哼一声——这事没完。",
    ].join("\n")

    const dup = detectDuplicateHeadings(raw)
    expect(dup.length).toBe(1)
    expect(dup[0]!.type).toBe("duplicate-chapter-heading")
    expect(dup[0]!.line).toBe(2)

    const punct = checkAndNormalizePunctuation(raw)
    expect(punct.changed).toBe(true)
    expect(punct.findings.some((f) => f.type === "ellipsis")).toBe(true)
    expect(punct.findings.some((f) => f.type === "double-hyphen")).toBe(true)
    expect(punct.findings.some((f) => f.type === "markdown-divider")).toBe(true)
    expect(punct.output).toContain("……你打算怎么算——")
    expect(punct.output).toContain("大概10到20两银子，少一文都不行……")
    expect(punct.output).toContain("<!-- 去味:跳过 -->")
    expect(punct.output).toContain("他冷哼一声——这事没完。")
    expect(punct.output).not.toContain("\n---\n")

    // Unclosed HTML comment is caught
    const unclosed = checkAndNormalizePunctuation("第一行\n<!-- 忘记闭合的注释\n第三行")
    expect(unclosed.findings.some((f) => f.type === "html-comment-unclosed")).toBe(true)

    // On-disk integrity + auto-fix punctuation flow
    withTempDir("opentrope-chapter-check-", (tmp) => {
      const chPath = path.join(tmp, "第001章_债主上门.md")
      const cleanParagraphs: string[] = ["## 第1章 债主上门"]
      const locations = ["前厅", "柜台", "廊下", "天井", "账房", "院门"]
      const items = ["借条", "账册", "印契", "银票", "木匣", "信封"]
      for (let i = 0; i < 60; i += 1) {
        const loc = locations[i % locations.length]!
        const item = items[i % items.length]!
        cleanParagraphs.push(
          i % 2 === 0
            ? `“第${i + 1}笔${item}在${loc}写得明明白白，你还想赖账不成？”掌柜指着条目发火。`
            : `陈安没接第${i + 1}回话茬，因为${loc}里那份${item}其实早在三年前就结清了，只是对方压根没打算讲理。`,
        )
      }
      // Inject one non-standard ellipsis to test auto-fix
      cleanParagraphs[2] = "“你少装糊涂...”掌柜冷笑一声。"
      fs.writeFileSync(chPath, `${cleanParagraphs.join("\n")}\n`, "utf-8")

      // Before fix: blocked by punctuation
      const before = checkChapterFile(chPath, { platform: "番茄" })
      expect(before.status).toBe("blocked")
      expect(before.punctuation.passed).toBe(false)
      expect(before.diskIntegrity?.ok).toBe(true)

      // With fixPunctuation: true -> fixed on disk & becomes ready!
      const after = checkChapterFile(chPath, { platform: "番茄", fixPunctuation: true })
      expect(after.punctuation.fixed).toBe(true)
      expect(after.punctuation.passed).toBe(true)
      expect(after.duplicateHeadings.length).toBe(0)
      expect(after.status).toBe("ready")
      expect(after.rhythm.verticalReadingRating).toBe("good")
      expect(formatChapterCheckPlain(after)).toContain("检查通过")

      // SHA-256 mismatch detection
      const drift = checkDiskIntegrity(chPath, { expectedSha256: "0".repeat(64) })
      expect(drift.ok).toBe(false)
      expect(drift.expectedSha256Matched).toBe(false)

      // Chapter number mismatch detection
      const wrongChNum = checkDiskIntegrity(chPath, { expectedChapterNumber: 5 })
      expect(wrongChNum.ok).toBe(false)
      expect(wrongChNum.chapterNumberMatches).toBe(false)

      // Missing file check
      const missing = checkDiskIntegrity(path.join(tmp, "第999章_不存在.md"))
      expect(missing.ok).toBe(false)
      expect(missing.exists).toBe(false)
    })

    // Paragraph rhythm: dense wall-of-text triggers advisory
    const denseText = Array.from({ length: 12 }, (_, idx) =>
      `第${idx + 1}段：`.concat("长街尽头的茶楼里人声鼎沸，伙计端着热茶穿梭在桌椅之间，桌上摆着账册与印泥，掌柜一边算账一边盘算着今年的收成与来年的租约。".repeat(2)),
    ).join("\n")
    const denseRhythm = analyzeParagraphRhythm(denseText)
    expect(denseRhythm.paragraphsOver100).toBeGreaterThanOrEqual(10)
    expect(denseRhythm.verticalReadingRating).toBe("too_dense")
  })
})

describe("Deterministic Tool 3: ai-patterns.ts (AI-Slop, Banned-Words & Degeneration Detector)", () => {
  test("detects Tier 1 toxic phrasing with exact line/offset while exempting dialogue and normal idioms", () => {
    const toxicProse = [
      "## 第3章 试探",
      "这根本不是谈判，而是赤裸裸的敲诈。",
      "他不是在求饶，是想拖延时间。",
      "门外的脚步不是援兵，而是追兵。",
      "那道声音不大，却稳稳压住了整个大厅。",
      "她语调很淡，但听得满屋人脊背发凉。",
      "没有掌声，没有喝彩，只有冷冰冰的算盘声。",
      "没有退路，没有外援，只有手里半截断刀。",
      "他靠的是真本事，不是运气。",
      "这一夜注定无人入眠。",
      "没人知道，这场风暴才刚刚开始。",
    ].join("\n")

    const report = detectAiPatterns(toxicProse, { mode: "long" })
    const types = new Set(report.findings.map((f) => f.type))
    expect(types.has("not-is-comparison")).toBe(true)
    expect(types.has("reverse-not-is")).toBe(true)
    expect(types.has("voice-contrast")).toBe(true)
    expect(types.has("negation-parade")).toBe(true)
    expect(types.has("trailer-ending")).toBe(true)
    expect(types.has("trailer-summary")).toBe(true)
    expect(report.needsReview).toBe(true)

    // Verify exact 1-based line numbers & 0-based character offsets
    const voiceHit = report.findings.find((f) => f.type === "voice-contrast")!
    expect(voiceHit.line).toBe(5)
    expect(toxicProse.slice(voiceHit.offset, voiceHit.offset + 4)).toBe("声音不大")

    // Dialogue & natural idioms should NOT trigger false positives
    const cleanDialogue = [
      "## 第4章 对质",
      "“这事不是我干的，而是王管事栽赃的！”他拍案而起。",
      "老周皱眉问道，这账本是不是动过手脚？要不是提前对过底单，今天非吃大亏不可。",
      "院里不是刮风就是下雨，连柴火都点不着。",
      "他轻笑一声，低笑两句便把茶杯放下，转身推门走了出去。",
    ].join("\n")

    const cleanReport = detectAiPatterns(cleanDialogue, { mode: "long" })
    expect(cleanReport.findings.some((f) => f.type === "not-is-comparison")).toBe(false)
    expect(cleanReport.findings.some((f) => f.type === "romance-cliche-tic")).toBe(false)
    expect(cleanReport.passed).toBe(true)
  })

  test("detects banned-words romance cliches, AI stock name clusters, degeneration, and respects whitelist & skip marker", () => {
    const slopAndDegen = [
      "## 第5章 退化样例",
      "脑子寄存处，不爱看就划走，求五星好评。",
      "陆砚深盯着林晚，骨节分明的大手扣住她的手腕，眼底闪过一丝不易察觉的幽光。",
      "这一段里出现了 **Markdown粗体残留** 和工程词 细纲 以及审查拼音 杀si 残片。",
      "他重复迈步向前走进了黑漆漆的走廊深处。",
      "他重复迈步向前走进了黑漆漆的走廊深处。",
      "结尾突然被模型中途截断没有句号",
    ].join("\n")

    const report = detectAiPatterns(slopAndDegen, { mode: "long" })
    const types = new Set(report.findings.map((f) => f.type))
    expect(types.has("author-meta-header")).toBe(true)
    expect(types.has("ai-stock-name-cluster")).toBe(true)
    expect(types.has("romance-cliche-tic")).toBe(true)
    expect(types.has("markdown-leak")).toBe(true)
    expect(types.has("meta-leak")).toBe(true)
    expect(types.has("censored-pinyin-leak")).toBe(true)
    expect(types.has("verbatim-repeat")).toBe(true)
    expect(types.has("truncated")).toBe(true)
    expect(report.passed).toBe(false)
    expect(report.counts.blocking).toBeGreaterThanOrEqual(4)

    // Whitelist masks book-local literal spans cleanly
    const whitelisted = detectAiPatterns("这根本不是谈判，而是赤裸裸的敲诈。\n", {
      whitelist: ["这根本不是谈判，而是赤裸裸的敲诈。"],
    })
    expect(whitelisted.findings.some((f) => f.type === "not-is-comparison")).toBe(false)

    // <!-- 去味:跳过 --> downgrades stylistic review_required to advisory, but NEVER exempts blocking degeneration
    const skippedText = [
      "## 第6章 跳过测试",
      "<!-- 去味:跳过 -->",
      "这一夜注定无人入眠。",
      "这里混进了 细纲 工程词。",
    ].join("\n")
    const skippedReport = detectAiPatterns(skippedText, { respectSkip: true })
    expect(skippedReport.exemptedBySkipMarker).toBe(true)
    const trailer = skippedReport.findings.find((f) => f.type === "trailer-summary")!
    expect(trailer.severity).toBe("advisory")
    expect(trailer.exempted).toBe("去味:跳过")
    const metaLeak = skippedReport.findings.find((f) => f.type === "meta-leak")!
    expect(metaLeak.severity).toBe("blocking")
    expect(skippedReport.passed).toBe(false)

    // Unified checkChapterText reports blocking status on meta-leak
    const unified = checkChapterText(skippedText, { target: 40 })
    expect(unified.status).toBe("blocked")
    expect(unified.blockingIssues.some((b) => b.type === "meta-leak")).toBe(true)
  })

  test("distinguishes decoupled long vs short profiles, catches calm-simile, dialectic hedging, multi-line panels, and near-repeat", () => {
    expect(LONG_AI_PATTERN_PROFILE.notIsAdvisoryMinHits).toBe(1)
    expect(SHORT_AI_PATTERN_PROFILE.notIsAdvisoryMinHits).toBe(3)
    expect(LONG_AI_PATTERN_PROFILE.emDash.reviewMinHits).toBe(8)
    expect(SHORT_AI_PATTERN_PROFILE.emDash.allowReviewRequired).toBe(false)
    expect(AI_PATTERN_SIGNAL_INDEX["calm-simile"].tier).toBe("tier1A_template")
    expect(AI_PATTERN_SIGNAL_INDEX["dialectic-hedging-tic"].tier).toBe("tier1A_template")

    // 1. Long vs short noise floor separation (single voice-contrast + single not-is)
    const singleHitText = [
      "这根本不是误会，而是早有预谋。",
      "她声音不大，却稳稳钉住了全场。",
      "说完她转身推门离开。",
    ].join("\n")
    const longSingle = detectAiPatterns(singleHitText, { format: "long" })
    expect(longSingle.mode).toBe("long")
    expect(longSingle.findings.some((f) => f.type === "not-is-comparison")).toBe(true)
    expect(longSingle.findings.some((f) => f.type === "voice-contrast")).toBe(true)

    const shortSingle = detectAiPatterns(singleHitText, { format: "short" })
    expect(shortSingle.mode).toBe("short")
    expect(shortSingle.findings.some((f) => f.type === "not-is-comparison")).toBe(false)
    expect(shortSingle.findings.some((f) => f.type === "voice-contrast")).toBe(false)

    // 2. Calm-simile (平静比喻腔): 1 hit -> advisory, 2 hits -> review_required; natural scenery exempt
    const calmOne = "她语气平静得好像在讨论明天的早饭。\n"
    const calmOneReport = detectAiPatterns(calmOne, { mode: "long" })
    const calmOneHit = calmOneReport.findings.find((f) => f.type === "calm-simile")
    expect(calmOneHit).toBeDefined()
    expect(calmOneHit!.severity).toBe("advisory")

    const calmTwo = [
      "她语气平静得好像在讨论明天的早饭。",
      "他神色平淡，像是在菜市场挑一根萝卜。",
    ].join("\n")
    const calmTwoReport = detectAiPatterns(calmTwo, { mode: "long" })
    const calmTwoHits = calmTwoReport.findings.filter((f) => f.type === "calm-simile")
    expect(calmTwoHits.length).toBe(2)
    expect(calmTwoHits.every((h) => h.severity === "review_required")).toBe(true)

    const sceneryCalm = "夜风散去后，湖面平静得像一面铜镜。\n"
    expect(detectAiPatterns(sceneryCalm, { mode: "long" }).findings.some((f) => f.type === "calm-simile")).toBe(false)

    // 3. Multi-line 【...】 status panel counting & masking
    const panelDoc = [
      "## 第1章 系统唤醒",
      "【个人属性面板",
      "宿主：陈安！",
      "骨节分明的大手等级：满级！",
      "换言之：不可否认的是面板里自带公文词！",
      "战力：9999！",
      "状态：激活！】",
      "陈安关掉眼前的淡蓝色面板，把半截凉透的馒头塞进嘴里。",
    ].join("\n")
    expect(countClosedPanels(panelDoc)).toBe(1)
    const panelReport = detectAiPatterns(panelDoc, { mode: "long" })
    expect(panelReport.panelCount).toBe(1)
    // Masked multi-line panel contents must NOT trigger romance/dialectic findings
    expect(panelReport.findings.some((f) => f.type === "romance-cliche-tic")).toBe(false)
    expect(panelReport.findings.some((f) => f.type === "dialectic-hedging-tic")).toBe(false)

    // 4. Dialectic hedging outside panels IS detected
    const dialecticDoc = [
      "与其说他在求情，不如说他在拖延时间。",
      "换言之，这笔账从一开始就算不平。",
    ].join("\n")
    const dialecticReport = detectAiPatterns(dialecticDoc, { mode: "long" })
    expect(dialecticReport.findings.some((f) => f.type === "dialectic-hedging-tic")).toBe(true)
    expect(formatAiPatternsSummaryLine(dialecticReport)).toContain("dialectic-hedging-tic:1")

    // 5. Updated degeneration: everyday role words exempt, non-book-world `系统` no longer exempts meta-leak, near-repeat caught
    const realWorldRole = "今晚的主角还没到场，读者现场提问的声音已经响成一片。\n"
    expect(detectAiPatterns(realWorldRole, { mode: "long" }).findings.some((f) => f.type === "meta-leak")).toBe(false)

    const urbanSystemMeta = "监控系统刚刚重启，本章的伏笔马上就会揭晓。\n"
    expect(detectAiPatterns(urbanSystemMeta, { mode: "long" }).findings.some((f) => f.type === "meta-leak")).toBe(true)

    const nearRepeatDoc = [
      "陈安把铜印放在桌角，手指轻轻叩了三下木板，院外风声顿止。",
      "掌柜端着一壶凉茶从后堂走出来，抬头扫了一眼窗棂。",
      "陈安把铜印放在桌角，手指轻轻叩了三下木板，院外风声顿止。",
    ].join("\n")
    expect(detectAiPatterns(nearRepeatDoc, { mode: "long" }).findings.some((f) => f.type === "near-repeat")).toBe(true)

    // 6. Auto-inference from short-story file layout (`正文.md` + `题材与大纲.md`)
    withTempDir("opentrope-short-auto-", (tmp) => {
      fs.writeFileSync(path.join(tmp, "题材与大纲.md"), "# 题材\n", "utf-8")
      const shortBodyPath = path.join(tmp, "正文.md")
      fs.writeFileSync(shortBodyPath, singleHitText, "utf-8")
      const autoReport = detectAiPatternsFile(shortBodyPath)
      expect(autoReport.mode).toBe("short")
      expect(autoReport.findings.some((f) => f.type === "voice-contrast")).toBe(false)
    })
  })
})
