/**
 * Tests for built-in 7 Subagents, 13 Skills intent router, and
 * separated MIT-attributed `templates/oh-story/` TemplateLoader.
 */

import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { gzipSync } from "node:zlib"
import {
  BUILTIN_SKILLS,
  BUILTIN_SUBAGENTS,
  TemplateLoader,
  listSkillDefinitions,
  listSubagentDefinitions,
  routeSkillIntent,
  type BundledTemplatesArchive,
} from "../src/index.ts"

describe("Built-in Subagent & Skill Registries", () => {
  test("registers all 7 subagents with accurate Tavern scope & Stream-to-Disk flags", () => {
    const agents = listSubagentDefinitions()
    expect(agents.length).toBe(7)

    expect(BUILTIN_SUBAGENTS["narrative-writer"].tavernAssemblyEligible).toBe(true)
    expect(BUILTIN_SUBAGENTS["narrative-writer"].streamToDiskEligible).toBe(true)
    expect(BUILTIN_SUBAGENTS["story-architect"].tavernAssemblyEligible).toBe(true)
    expect(BUILTIN_SUBAGENTS["character-designer"].tavernAssemblyEligible).toBe(true)

    expect(BUILTIN_SUBAGENTS["consistency-checker"].tavernAssemblyEligible).toBe(false)
    expect(BUILTIN_SUBAGENTS["consistency-checker"].readOnly).toBe(true)
    expect(BUILTIN_SUBAGENTS["chapter-extractor"].tavernAssemblyEligible).toBe(false)
    expect(BUILTIN_SUBAGENTS["story-explorer"].tavernAssemblyEligible).toBe(false)
    expect(BUILTIN_SUBAGENTS["story-researcher"].tavernAssemblyEligible).toBe(false)
  })

  test("registers all 13 skills and routes slash commands & natural intents cleanly", () => {
    expect(listSkillDefinitions().length).toBe(13)
    expect(BUILTIN_SKILLS.story.activatesTavernScope).toBe(true)
    expect(BUILTIN_SKILLS["story-long-write"].activatesTavernScope).toBe(true)
    expect(BUILTIN_SKILLS["story-short-write"].activatesTavernScope).toBe(false)

    expect(routeSkillIntent("/story-long-write 写第3章")).toBe("story-long-write")
    expect(routeSkillIntent("/story-short-write 写个盐言故事")).toBe("story-short-write")
    expect(routeSkillIntent("帮我拆这本书的黄金三章")).toBe("story-long-analyze")
    expect(routeSkillIntent("导入酒馆聊天记录")).toBe("story-import")
    expect(routeSkillIntent("帮我审一下第5章")).toBe("story-review")
    expect(routeSkillIntent("这一章太AI了去AI味")).toBe("story-deslop")
    expect(routeSkillIntent("/story")).toBe("story")
  })

  test("TemplateLoader loads all 7 subagent templates, 13 skill templates, genre baselines, and MIT attribution", () => {
    const loader = new TemplateLoader()
    const available = loader.listAvailableTemplates()

    expect(available.agents.length).toBe(7)
    expect(available.skills.length).toBe(13)
    expect(available.longGenres).toContain("通用长篇.md")
    expect(available.shortGenres).toContain("通用短篇.md")

    for (const agent of listSubagentDefinitions()) {
      const tpl = loader.loadSubagentTemplate(agent.name)
      expect(tpl.content).toContain(`name: ${agent.name}`)
      expect(tpl.attribution).toBe("oh-story-claudecode (MIT)")
    }

    for (const skill of listSkillDefinitions()) {
      const tpl = loader.loadSkillTemplate(skill.name)
      expect(tpl.content).toContain(`name: ${skill.name}`)
    }

    // Unknown genre safely falls back to 通用长篇.md / 通用短篇.md
    expect(loader.loadGenrePack("long", "未注册新题材").content).toContain("通用长篇")
    expect(loader.loadGenrePack("short", "未注册短篇").content).toContain("通用短篇")

    // Verify LICENSE.MIT exists cleanly inside templates/oh-story/
    const mitPath = path.join(loader.getRoot(), "LICENSE.MIT")
    expect(fs.existsSync(mitPath)).toBe(true)
    expect(fs.readFileSync(mitPath, "utf-8")).toContain("oh-story-claudecode")
  })

  test("TemplateLoader serves all 13 skills, 7 subagents, genres, references, and manifests from bundled archive", () => {
    const diskLoader = new TemplateLoader()
    const files: Record<string, string> = {}
    const walk = (dir: string, prefix: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === ".DS_Store") continue
        const abs = path.join(dir, entry.name)
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(abs, rel)
        else if (entry.isFile()) files[rel] = fs.readFileSync(abs, "utf-8")
      }
    }
    walk(diskLoader.getRoot(), "")

    const archive: BundledTemplatesArchive = {
      encoding: "gzip-json-base64",
      data: gzipSync(JSON.stringify(files), { level: 6 }).toString("base64"),
    }

    const bundledLoader = new TemplateLoader("/nonexistent-bunfs-root", { bundled: archive })
    expect(bundledLoader.isBundled()).toBe(true)
    expect(bundledLoader.hasUpstreamLayout()).toBe(true)

    const catalog = bundledLoader.listAvailableTemplates()
    expect(catalog.skills.length).toBe(13)
    expect(catalog.agents.length).toBe(7)
    expect(catalog.longGenres.length).toBe(38)
    expect(catalog.shortGenres.length).toBe(24)
    expect(catalog.longGenres).toContain("通用长篇.md")
    expect(catalog.shortGenres).toContain("通用短篇.md")
    expect(catalog.references.length).toBeGreaterThan(0)

    const skillEntries = bundledLoader.listBuiltinSkillFiles()
    expect(skillEntries.length).toBe(13)
    for (const entry of skillEntries) {
      expect(entry.bundled).toBe(true)
      expect(entry.filePath).toBe(`skill://${entry.id}/SKILL.md`)
      expect(entry.skillDir).toBe(`skill://${entry.id}`)
      expect(entry.body.length).toBeGreaterThan(100)
      expect(entry.content).toContain("<!-- opentrope-overlay:")
    }

    const longWrite = skillEntries.find((s) => s.id === "story-long-write")!
    expect(longWrite.virtualFiles).toBeDefined()
    expect(longWrite.virtualFiles?.["references/flow-drafting.md"]).toContain("Stream-to-Disk")

    const writer = bundledLoader.loadSubagentTemplate("narrative-writer")
    expect(writer.overlayApplied).toBe(true)
    expect(writer.content).toContain("# 第N章 章节名")
    expect(writer.content).toContain("正文/.history/")
    expect(writer.content).not.toContain("变量结算与剧情总结交由 `logistics` 槽异步完成")

    expect(bundledLoader.loadGenrePack("long", "未知题材").content).toContain("通用长篇")
    expect(bundledLoader.loadReference("flow-drafting.md").overlayApplied).toBe(true)
    expect(bundledLoader.loadRelative("LICENSE.MIT").content).toContain("oh-story-claudecode")
    expect(bundledLoader.getUpstreamManifest()?.skillDirs.length).toBe(13)
    expect(bundledLoader.getOverlayManifest()?.patches.length).toBeGreaterThan(20)
    expect(() => bundledLoader.loadRelative("../../package.json")).toThrow(/escapes template root/)
  })
})
