/**
 * Tests for built-in 7 Subagents, 14 Skills intent router, and
 * separated MIT-attributed `templates/oh-story/` TemplateLoader.
 */

import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as path from "node:path"
import {
  BUILTIN_SKILLS,
  BUILTIN_SUBAGENTS,
  TemplateLoader,
  listSkillDefinitions,
  listSubagentDefinitions,
  routeSkillIntent,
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

  test("registers all 14 skills and routes slash commands & natural intents cleanly", () => {
    expect(listSkillDefinitions().length).toBe(14)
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

  test("TemplateLoader loads all 7 subagent templates, 14 skill templates, genre baselines, and MIT attribution", () => {
    const loader = new TemplateLoader()
    const available = loader.listAvailableTemplates()

    expect(available.agents.length).toBe(7)
    expect(available.skills.length).toBe(14)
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
})
