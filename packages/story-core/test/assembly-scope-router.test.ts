/**
 * Tests for ScopeGate, ConcurrentPresetRouter, DualModeOverlayFilter,
 * and ScopedPromptAssembler with live @opentrope/tavern-compat & @opentrope/story-state.
 */

import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { StoryStateStore, createDefaultNovelSchema } from "@opentrope/story-state"
import {
  ConcurrentPresetRouter,
  DualModeOverlayFilter,
  ScopeGate,
  ScopedPromptAssembler,
  createStoryStateBridge,
  createTavernCompatBridge,
  filterStyleGuideSections,
  parseStyleGuideMarkdown,
  type TavernPresetDocument,
} from "../src/index.ts"

function buildSyntheticPreset(name: string, temp: number, squash: boolean): TavernPresetDocument {
  return {
    name,
    temperature: temp,
    top_p: 0.95,
    openai_max_tokens: 4096,
    squash_system_messages: squash,
    prompts: [
      {
        identifier: "main_sys",
        name: "Main Literary System",
        role: "system",
        system_prompt: true,
        content: `Preset=${name}; Summary={{xbgetvar::demo.summary}}; Char={{char}}`,
        enabled: true,
      },
      {
        identifier: "worldInfoBefore",
        name: "World Info (before)",
        marker: true,
        enabled: true,
      },
      {
        identifier: "rp_2nd_person",
        name: "强制第二人称视角规则",
        role: "system",
        content: "始终使用第二人称，必须以「你」称呼 {{user}}。",
        enabled: true,
      },
      {
        identifier: "rp_anti_impersonate",
        name: "防抢话协议",
        role: "system",
        content: "防抢话：严禁代替 {{user}} 说话或替用户做行动决策。",
        enabled: true,
      },
      {
        identifier: "rp_choices",
        name: "互动选项按钮",
        role: "system",
        content: "每次回复末尾必须给出 4 个行动选项供玩家选择：<options>...</options>",
        enabled: true,
      },
      {
        identifier: "rp_frontend_script",
        name: "前端美化状态栏脚本",
        role: "system",
        content: "每次输出附带 HTML 状态栏与 <script>window.renderHud()</script> 代码。",
        enabled: true,
      },
      {
        identifier: "literary_craft",
        name: "文学节奏控制",
        role: "system",
        content: "保持克制白描与具象感官描写，推进核心冲突。",
        enabled: true,
      },
      {
        identifier: "chatHistory",
        name: "Chat History",
        marker: true,
        enabled: true,
      },
      {
        identifier: "trailing_prefill",
        name: "Assistant Prefill",
        role: "assistant",
        content: "夜色渐沉，",
        enabled: true,
      },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: "main_sys", enabled: true },
          { identifier: "worldInfoBefore", enabled: true },
          { identifier: "rp_2nd_person", enabled: true },
          { identifier: "rp_anti_impersonate", enabled: true },
          { identifier: "rp_choices", enabled: true },
          { identifier: "rp_frontend_script", enabled: true },
          { identifier: "literary_craft", enabled: true },
          { identifier: "chatHistory", enabled: true },
          { identifier: "trailing_prefill", enabled: true },
        ],
      },
    ],
    extensions: {
      regex_scripts: [
        {
          scriptName: "Strip debug tag",
          findRegex: "/\\[DEBUG\\]/g",
          replaceString: "",
          placement: [2],
          disabled: false,
        },
      ],
    },
  }
}

describe("ScopeGate", () => {
  const gate = new ScopeGate()

  test("activates for main session in tavern mode", () => {
    const res = gate.evaluate({ mode: "tavern", sessionKind: "main", activeSkill: null })
    expect(res.active).toBe(true)
    expect(res.overlayMode).toBe("tavern")
    expect(res.applyTavernPreset).toBe(true)
    expect(res.applyWorldInfo).toBe(true)
    expect(res.applyVariables).toBe(true)
  })

  test("auto-applies for plan/write/tavern across main, subagents, and utility; isolates build by default", () => {
    const storyRes = gate.evaluate({ mode: "write", sessionKind: "main", activeSkill: "story" })
    expect(storyRes.active).toBe(true)
    expect(storyRes.level).toBe("full")
    expect(storyRes.overlayMode).toBe("write")

    const longRes = gate.evaluate({
      mode: "plan",
      sessionKind: "main",
      activeSkill: "story-long-write",
    })
    expect(longRes.active).toBe(true)
    expect(longRes.overlayMode).toBe("plan")

    // Plain chat in plan/write/tavern auto-applies preset + style
    const plainPlanRes = gate.evaluate({
      mode: "plan",
      sessionKind: "main",
      activeSkill: null,
    })
    expect(plainPlanRes.active).toBe(true)
    expect(plainPlanRes.overlayMode).toBe("plan")

    // Lean short-story skill outside tavern stays exempt
    const shortRes = gate.evaluate({
      mode: "write",
      sessionKind: "main",
      activeSkill: "story-short-write",
    })
    expect(shortRes.active).toBe(false)
    expect(shortRes.level).toBe("none")
    expect(shortRes.overlayMode).toBe("none")

    // Build defaults to off across main/subagent/utility, and supports light / full
    const buildOff = gate.evaluate({ mode: "build", sessionKind: "main", buildPreset: "off" })
    expect(buildOff.active).toBe(false)
    expect(buildOff.level).toBe("none")

    const buildSubagentOff = gate.evaluate({
      mode: "write",
      rootMode: "build",
      sessionKind: "subagent",
      subagentName: "narrative-writer",
      buildPreset: "off",
    })
    expect(buildSubagentOff.active).toBe(false)

    const buildLight = gate.evaluate({ mode: "build", sessionKind: "utility", buildPreset: "light" })
    expect(buildLight.active).toBe(true)
    expect(buildLight.level).toBe("light")
    expect(buildLight.applyTavernPreset).toBe(false)
    expect(buildLight.applyStyleGuide).toBe(true)

    const buildFull = gate.evaluate({ mode: "build", sessionKind: "main", buildPreset: "full" })
    expect(buildFull.active).toBe(true)
    expect(buildFull.level).toBe("full")
    expect(buildFull.applyTavernPreset).toBe(true)
    expect(buildFull.overlayMode).toBe("build")
  })

  test("inherits parent rootMode for all subagents and utility calls", () => {
    for (const subagent of [
      "story-architect",
      "narrative-writer",
      "character-designer",
      "consistency-checker",
      "chapter-extractor",
      "story-explorer",
      "story-researcher",
    ] as const) {
      const writeRes = gate.evaluate({
        mode: "write",
        rootMode: "write",
        sessionKind: "subagent",
        subagentName: subagent,
      })
      expect(writeRes.active).toBe(true)
      expect(writeRes.overlayMode).toBe("write")

      const tavernRes = gate.evaluate({
        mode: "write",
        rootMode: "tavern",
        sessionKind: "subagent",
        subagentName: subagent,
      })
      expect(tavernRes.active).toBe(true)
      expect(tavernRes.overlayMode).toBe("tavern")

      const buildRes = gate.evaluate({
        mode: "write",
        rootMode: "build",
        buildPreset: "off",
        sessionKind: "subagent",
        subagentName: subagent,
      })
      expect(buildRes.active).toBe(false)
    }

    const utilPlan = gate.evaluate({ mode: "plan", rootMode: "plan", sessionKind: "utility" })
    expect(utilPlan.active).toBe(true)
    expect(utilPlan.overlayMode).toBe("plan")
  })
})

describe("ConcurrentPresetRouter", () => {
  test("resolves multi-provider (provider_id, model_glob) concurrently with specificity & isolation", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-router-"))
    try {
      const geminiPath = path.join(tmpDir, "gemini.preset.json")
      const glmPath = path.join(tmpDir, "glm.preset.json")
      const fallbackPath = path.join(tmpDir, "fallback.preset.json")

      fs.writeFileSync(
        geminiPath,
        JSON.stringify(buildSyntheticPreset("GeminiHighTemp", 2.0, true)),
        "utf-8",
      )
      fs.writeFileSync(
        glmPath,
        JSON.stringify(buildSyntheticPreset("GlmBalanced", 0.98, false)),
        "utf-8",
      )
      fs.writeFileSync(
        fallbackPath,
        JSON.stringify(buildSyntheticPreset("GenericFallback", 0.8, false)),
        "utf-8",
      )

      const router = new ConcurrentPresetRouter({
        baseDir: tmpDir,
        bindings: [
          { provider_id: "*", model_glob: "*", preset: "fallback.preset.json" },
          { provider_id: "newapi", model_glob: "*gemini*", preset: "gemini.preset.json" },
          { provider_id: "zhipu", model_glob: "*glm-4*", preset: "glm.preset.json" },
        ],
      })

      // Fire 3 concurrent resolutions across different providers/models simultaneously
      const [rGemini, rGlm, rOther] = await router.resolveMany([
        { providerId: "newapi", modelId: "gemini-2.5-pro-preview" },
        { providerId: "zhipu", modelId: "glm-4.7-plus" },
        { providerId: "deepseek", modelId: "deepseek-chat" },
      ])

      expect(rGemini?.preset.name).toBe("GeminiHighTemp")
      expect(rGemini?.sampling.temperature).toBe(2.0)
      expect(rGemini?.sampling.squash_system_messages).toBe(true)

      expect(rGlm?.preset.name).toBe("GlmBalanced")
      expect(rGlm?.sampling.temperature).toBe(0.98)
      expect(rGlm?.sampling.squash_system_messages).toBe(false)

      expect(rOther?.preset.name).toBe("GenericFallback")
      expect(rOther?.sampling.temperature).toBe(0.8)

      // Prove per-call deep isolation: mutating one route does NOT contaminate subsequent calls
      rGemini!.preset.prompts[0].content = "MUTATED"
      const rGeminiFresh = await router.resolve("newapi", "gemini-2.5-pro-preview")
      expect(rGeminiFresh?.preset.prompts[0].content).not.toBe("MUTATED")
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe("DualModeOverlayFilter", () => {
  const filter = new DualModeOverlayFilter()

  test("disables all 4 RP-only categories in write mode WITHOUT mutating source preset", () => {
    const source = buildSyntheticPreset("ImmutablePreset", 1.2, false)
    const snapshotBefore = JSON.stringify(source)

    const writeResult = filter.apply(source, "write")

    // Source JSON MUST remain 100% untouched
    expect(JSON.stringify(source)).toBe(snapshotBefore)

    const disabledIds = writeResult.disabledByOverlay.map((d) => d.identifier)
    expect(disabledIds).toContain("rp_2nd_person")
    expect(disabledIds).toContain("rp_anti_impersonate")
    expect(disabledIds).toContain("rp_choices")
    expect(disabledIds).toContain("rp_frontend_script")

    const activeIds = writeResult.orderedActivePrompts.map((p) => p.identifier)
    expect(activeIds).toContain("main_sys")
    expect(activeIds).toContain("literary_craft")
    expect(activeIds).toContain("chatHistory")
    expect(activeIds).not.toContain("rp_2nd_person")
    expect(activeIds).not.toContain("rp_frontend_script")
  })

  test("preserves RP-only blocks in tavern mode and respects explicit overrides", () => {
    const source = buildSyntheticPreset("TavernPreset", 1.2, false)
    const tavernResult = filter.apply(source, "tavern")
    expect(tavernResult.disabledByOverlay.length).toBe(0)
    expect(tavernResult.orderedActivePrompts.map((p) => p.identifier)).toContain("rp_choices")

    // Explicit enable override in write mode keeps a pinned block
    const pinnedWrite = filter.apply(source, "write", {
      enableIdentifiers: ["rp_choices"],
      disableIdentifiers: ["literary_craft"],
    })
    const activeIds = pinnedWrite.orderedActivePrompts.map((p) => p.identifier)
    expect(activeIds).toContain("rp_choices")
    expect(activeIds).not.toContain("literary_craft")
    expect(pinnedWrite.manuallyDisabled).toContain("literary_craft")

    // Prompt overrides + regexOverrides + 4-mode isolation
    const planOverlay = filter.apply(source, "plan", {
      promptOverrides: { literary_craft: false, rp_choices: true },
      regexOverrides: { "Strip debug tag": false },
    })
    const planIds = planOverlay.orderedActivePrompts.map((p) => p.identifier)
    expect(planIds).toContain("rp_choices")
    expect(planIds).not.toContain("literary_craft")
    expect(planOverlay.effectiveRegexScripts[0]?.disabled).toBe(true)
    expect(source.extensions?.regex_scripts?.[0]?.disabled).toBe(false)
  })
})

describe("parseStyleGuideMarkdown & filterStyleGuideSections", () => {
  test("splits on H2 outside fences, deduplicates headings, and applies overrides", () => {
    const md = [
      "# 书稿文风规范",
      "",
      "总体基调：克制冷峻。",
      "",
      "## 叙事视角",
      "第三人称有限视角。",
      "",
      "## 对话节奏",
      "```markdown",
      "## 代码块内的假标题不应切分",
      "```",
      "短句为主。",
      "",
      "## 对话节奏",
      "补充：少用感叹号。",
    ].join("\n")

    const parsed = parseStyleGuideMarkdown(md)
    expect(parsed.title).toBe("书稿文风规范")
    expect(parsed.sections.map((s) => s.id)).toEqual([
      "sec:preamble",
      "h2:叙事视角",
      "h2:对话节奏",
      "h2:对话节奏#2",
    ])

    const filtered = filterStyleGuideSections(parsed, { "h2:对话节奏": false })
    expect(filtered.enabledIds).toEqual(["sec:preamble", "h2:叙事视角", "h2:对话节奏#2"])
    expect(filtered.disabledIds).toEqual(["h2:对话节奏"])
    expect(filtered.text).toContain("总体基调")
    expect(filtered.text).not.toContain("代码块内的假标题不应切分")
    expect(filtered.text).toContain("少用感叹号")
  })
})

describe("ScopedPromptAssembler (live integration with story-state + tavern-compat)", () => {
  test("triggers WorldInfo via Variable-to-WorldInfo pre-scan and soft-links {{xbgetvar::...}}", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-asm-"))
    const store = new StoryStateStore({
      projectRoot: tmpDir,
      initialVariables: createDefaultNovelSchema({
        position: { volume: 1, chapter: 2, story_time: "冬夜", scene: "霜刃阁" },
        next_chapter_commitments: ["主角必须出示青铜令牌"],
      }) as unknown as Record<string, never>,
    })

    try {
      const stateBridge = createStoryStateBridge(store)
      const tavernBridge = createTavernCompatBridge()
      const router = new ConcurrentPresetRouter({
        bindings: [{ provider_id: "newapi", model_glob: "*gemini*", preset: "gem" }],
        presets: { gem: buildSyntheticPreset("GemPreset", 1.8, true) },
      })
      const assembler = new ScopedPromptAssembler({
        presetRouter: router,
        storyState: stateBridge,
        tavernCompat: tavernBridge,
      })

      // Inheriting subagent (consistency-checker under write) mounts preset + WorldInfo
      const subagentCtx = await assembler.assembleForTurn({
        mode: "write",
        rootMode: "write",
        sessionKind: "subagent",
        subagentName: "consistency-checker",
        providerId: "newapi",
        modelId: "gemini-2.5-pro",
        systemInstruction: "Audit factual consistency only.",
        userPrompt: "Check chapter 2.",
      })
      expect(subagentCtx.scope.active).toBe(true)
      expect(subagentCtx.scope.overlayMode).toBe("write")
      expect(subagentCtx.route?.preset.name).toBe("GemPreset")

      // Build mode with build_preset="off" MUST stay completely exempt
      const buildOffCtx = await assembler.assembleForTurn({
        mode: "build",
        rootMode: "build",
        buildPreset: "off",
        sessionKind: "main",
        providerId: "newapi",
        modelId: "gemini-2.5-pro",
        systemInstruction: "Debug TypeScript code.",
        userPrompt: "Fix build failure.",
      })
      expect(buildOffCtx.scope.active).toBe(false)
      expect(buildOffCtx.route).toBeNull()
      expect(buildOffCtx.messages.length).toBe(2)

      // Build mode with build_preset="light" injects filtered 文风.md + WorldInfo only
      const buildLightCtx = await assembler.assembleForTurn({
        mode: "build",
        buildPreset: "light",
        sessionKind: "main",
        providerId: "newapi",
        modelId: "gemini-2.5-pro",
        styleGuideMarkdown: "# 文风\n\n## 用词\n简练\n\n## 禁区\n勿用华丽辞藻",
        overlayOverride: { styleSectionOverrides: { "h2:禁区": false } },
        userPrompt: "检查霜刃阁章节格式。",
        lorebookEntries: [
          {
            id: 1,
            keys: ["霜刃阁"],
            comment: "霜刃阁设定",
            content: "霜刃阁位于北城悬崖，入阁者须验青铜令牌。",
            insertion_order: 50,
            enabled: true,
            position: "before_char",
          },
        ],
      })
      expect(buildLightCtx.scope.level).toBe("light")
      expect(buildLightCtx.route).toBeNull()
      expect(buildLightCtx.trailingAssistantPrefill).toBeNull()
      expect(buildLightCtx.activatedStyleSectionIds).toEqual(["sec:preamble", "h2:用词"])
      const lightText = buildLightCtx.messages.map((m) => m.content).join("\n")
      expect(lightText).toContain("简练")
      expect(lightText).not.toContain("勿用华丽辞藻")
      expect(lightText).toContain("霜刃阁位于北城悬崖")

      // Creative subagent activates WorldInfo via state variable '霜刃阁' + write overlay
      const creativeCtx = await assembler.assembleForTurn({
        mode: "write",
        sessionKind: "subagent",
        subagentName: "narrative-writer",
        providerId: "newapi",
        modelId: "gemini-2.5-pro",
        userPrompt: "继续写主角登楼后的对峙戏。",
        lorebookEntries: [
          {
            id: 1,
            keys: ["霜刃阁"],
            comment: "霜刃阁设定",
            content: "霜刃阁位于北城悬崖，入阁者须验青铜令牌。",
            insertion_order: 50,
            enabled: true,
            position: "before_char",
          },
        ],
      })

      expect(creativeCtx.scope.active).toBe(true)
      expect(creativeCtx.activatedWorldInfoIds).toContain(1)
      expect(creativeCtx.trailingAssistantPrefill).toBe("夜色渐沉，")
      const fullText = creativeCtx.messages.map((m) => m.content).join("\n")
      expect(fullText).toContain("霜刃阁位于北城悬崖")
      // RP-only prompts filtered out in write mode
      expect(fullText).not.toContain("防抢话")
      expect(fullText).not.toContain("<script>")
    } finally {
      store.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test("applies project .opentrope/xbgetvar-map.json overrides over built-in semantic mappings and renders EJS WorldInfo", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-asm-xb-"))
    fs.mkdirSync(path.join(tmpDir, ".opentrope"), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, ".opentrope", "xbgetvar-map.json"),
      JSON.stringify({
        mappings: {
          "demo.summary": "custom.summary_override",
          "world.motto": { source: "variable", path: "custom.motto" },
        },
      }),
      "utf-8",
    )

    const store = new StoryStateStore({
      projectRoot: tmpDir,
      initialVariables: {
        ...createDefaultNovelSchema({
          position: { volume: 1, chapter: 7, story_time: "大雪", scene: "霜刃阁" },
        }),
        custom: {
          summary_override: "来自项目级映射表的定制摘要",
          motto: "雪夜持灯，寸步不让",
        },
      } as unknown as Record<string, never>,
    })

    try {
      const stateBridge = createStoryStateBridge(store, { projectRoot: tmpDir })
      const tavernBridge = createTavernCompatBridge()
      const router = new ConcurrentPresetRouter({
        bindings: [{ provider_id: "newapi", model_glob: "*", preset: "gem" }],
        presets: { gem: buildSyntheticPreset("OverridePreset", 1.1, false) },
      })
      const assembler = new ScopedPromptAssembler({
        presetRouter: router,
        storyState: stateBridge,
        tavernCompat: tavernBridge,
      })

      const assembled = await assembler.assembleForTurn({
        mode: "tavern",
        sessionKind: "main",
        providerId: "newapi",
        modelId: "glm-5",
        projectRoot: tmpDir,
        userPrompt: "进入霜刃阁，检查第几章。",
        lorebookEntries: [
          {
            id: 42,
            keys: ["霜刃阁"],
            comment: "霜刃阁动态条目",
            content:
              "当前章节：第<%= getvar('position.chapter') %>章；家训={{xbgetvar::world.motto}}",
            insertion_order: 50,
            enabled: true,
            position: "before_char",
          },
        ],
      })

      const joined = assembled.messages.map((m) => m.content).join("\n")
      expect(joined).toContain("Summary=来自项目级映射表的定制摘要")
      expect(joined).toContain("当前章节：第7章")
      expect(joined).toContain("家训=雪夜持灯，寸步不让")
    } finally {
      store.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
