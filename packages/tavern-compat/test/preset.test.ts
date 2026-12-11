/**
 * Synthetic tests for Chat Completion Preset Parser, Overlay, and PromptManager.
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from "bun:test"
import {
  RegexPlacement,
  WorldInfoPosition,
  WorldInfoRole,
  applyPresetOverlay,
  assemblePrompt,
  createWriteModeOverlay,
  extractSamplingParams,
  getOrderedPrompts,
  parsePreset,
  type CharacterCardV3,
  type ChatCompletionPreset,
  type VariableAccessor,
} from "../src/index.ts"

function makeSyntheticPreset(squashSystem = false): ChatCompletionPreset {
  return parsePreset({
    temperature: 1.85,
    top_p: 0.95,
    top_k: 64,
    openai_max_tokens: 16384,
    squash_system_messages: squashSystem,
    function_calling: false,
    prompts: [
      {
        identifier: "sys_core",
        name: "核心文学系统指令",
        role: "system",
        content: "你是资深小说叙事引擎，服务于 {{char}} 与 {{user}}。",
        injection_position: 0,
      },
      {
        identifier: "rp_anti_godmod",
        name: "防抢话规则",
        role: "system",
        content: "严禁替 {{user}} 做决定或说台词，必须严格防抢话。",
        injection_position: 0,
      },
      {
        identifier: "rp_choices",
        name: "互动选项按钮",
        role: "system",
        content: "每次回复结尾提供3个行动选项供玩家选择。",
        injection_position: 0,
      },
      {
        identifier: "xb_summary",
        name: "前情提要注入",
        role: "system",
        content: "前情提要：{{xbgetvar::story.summary}} | 文风：{{xbgetvar::story.WritingStyle}}",
        injection_position: 0,
      },
      { identifier: "personaDescription", name: "Persona", marker: true, role: "system" },
      { identifier: "worldInfoBefore", name: "WI Before", marker: true, role: "system" },
      { identifier: "charDescription", name: "Char Desc", marker: true, role: "system" },
      { identifier: "charPersonality", name: "Char Pers", marker: true, role: "system" },
      { identifier: "scenario", name: "Scenario", marker: true, role: "system" },
      { identifier: "worldInfoAfter", name: "WI After", marker: true, role: "system" },
      { identifier: "dialogueExamples", name: "Dialogue Examples", marker: true, role: "system" },
      { identifier: "chatHistory", name: "Chat History", marker: true },
      {
        identifier: "in_chat_reminder",
        name: "深度提醒",
        role: "system",
        content: "深度校验：上一条消息是 {{LastMessage}}。",
        injection_position: 1,
        injection_depth: 1,
        injection_order: 50,
      },
      {
        identifier: "user_nudge",
        name: "创作触发指令",
        role: "user",
        content: "根据 {{LastUserMessage}} 推进下一段剧情。",
        injection_position: 0,
      },
      {
        identifier: "assistant_prefill",
        name: "尾部预填",
        role: "assistant",
        content: "<prose>",
        injection_position: 0,
      },
    ],
    prompt_order: [
      {
        character_id: 100000,
        order: [{ identifier: "chatHistory", enabled: true }],
      },
      {
        character_id: 100001,
        order: [
          { identifier: "sys_core", enabled: true },
          { identifier: "rp_anti_godmod", enabled: true },
          { identifier: "rp_choices", enabled: true },
          { identifier: "xb_summary", enabled: true },
          { identifier: "personaDescription", enabled: true },
          { identifier: "worldInfoBefore", enabled: true },
          { identifier: "charDescription", enabled: true },
          { identifier: "charPersonality", enabled: true },
          { identifier: "scenario", enabled: true },
          { identifier: "worldInfoAfter", enabled: true },
          { identifier: "dialogueExamples", enabled: true },
          { identifier: "chatHistory", enabled: true },
          { identifier: "in_chat_reminder", enabled: true },
          { identifier: "user_nudge", enabled: true },
          { identifier: "assistant_prefill", enabled: true },
        ],
      },
    ],
    extensions: {
      regex_scripts: [
        {
          id: "clean-prompt-ooc",
          scriptName: "Strip OOC before LLM",
          findRegex: "/\\(OOC:[^)]*\\)/g",
          replaceString: "",
          placement: [RegexPlacement.USER_INPUT],
          promptOnly: true,
          markdownOnly: false,
        },
      ],
    },
  })
}

function makeCardWithEjsAndDepth(): CharacterCardV3 {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: "白鸦",
      description: "白鸦是守望塔的记录员。",
      personality: "敏锐、冷静",
      scenario: "冬夜的守望塔",
      first_mes: "雪停了。",
      mes_example: "<START>\n白鸦：记录已归档。",
      creator_notes: "",
      system_prompt: "",
      post_history_instructions: "",
      alternate_greetings: [],
      tags: [],
      creator: "Test",
      character_version: "1.0",
      extensions: {
        depth_prompt: {
          prompt: "卡片深度提示：保持冷色调意象。",
          depth: 0,
          role: "system",
        },
      },
      character_book: {
        entries: [
          {
            id: 1,
            comment: "阶段世界书",
            keys: ["冰原"],
            content:
              "<%_ if (getvar('stat_data.天数') < 75) { _%>初冬阶段：冰原尚未完全封冻。<%_ } else { _%>严冬阶段：暴雪封路。<%_ } _%>",
            constant: false,
            insertion_order: 10,
            enabled: true,
            extensions: { position: WorldInfoPosition.BEFORE_CHAR },
          },
          {
            id: 2,
            comment: "深度世界书",
            keys: ["寒潮"],
            content: "变量预扫命中：寒潮已侵入防线。",
            constant: false,
            insertion_order: 20,
            enabled: true,
            extensions: {
              position: WorldInfoPosition.AT_DEPTH,
              depth: 0,
              role: WorldInfoRole.SYSTEM,
            },
          },
        ],
      },
    },
  }
}

describe("Preset Parser, Non-Destructive Overlay & PromptManager", () => {
  test("prefers character_id 100001 and creates non-destructive write-mode overlay", () => {
    const preset = makeSyntheticPreset(false)
    const params = extractSamplingParams(preset)
    expect(params.temperature).toBe(1.85)
    expect(params.top_k).toBe(64)
    expect(params.openai_max_tokens).toBe(16384)
    expect(params.squash_system_messages).toBe(false)

    const overlay = createWriteModeOverlay(preset)
    expect(overlay.toggles.rp_anti_godmod).toBe(false)
    expect(overlay.toggles.rp_choices).toBe(false)
    expect(overlay.disabledReasons?.rp_anti_godmod).toBe("rp_anti_impersonation")
    expect(overlay.disabledReasons?.rp_choices).toBe("rp_interactive_choices")

    // Source preset remains 100% untouched
    const rawOrdered = getOrderedPrompts(preset)
    expect(rawOrdered.find((p) => p.identifier === "rp_anti_godmod")?.enabled).toBe(true)

    const overlaidOrdered = getOrderedPrompts(preset, { overlay })
    expect(overlaidOrdered.find((p) => p.identifier === "rp_anti_godmod")?.enabled).toBe(false)
    expect(overlaidOrdered.find((p) => p.identifier === "sys_core")?.enabled).toBe(true)

    const appliedClone = applyPresetOverlay(preset, overlay)
    expect(
      appliedClone.prompt_order
        .find((g) => g.character_id === 100001)
        ?.order.find((o) => o.identifier === "rp_choices")?.enabled,
    ).toBe(false)
    // Original still true
    expect(
      preset.prompt_order
        .find((g) => g.character_id === 100001)
        ?.order.find((o) => o.identifier === "rp_choices")?.enabled,
    ).toBe(true)
  })

  test("assembles multi-role messages, pos=0 markers, pos=1 depth, WI EJS, xbgetvar, and trailing assistant prefill", async () => {
    const preset = makeSyntheticPreset(false)
    const overlay = createWriteModeOverlay(preset)
    const card = makeCardWithEjsAndDepth()

    const vars: VariableAccessor = {
      getVar: (path) => (path === "stat_data.天数" ? 30 : undefined),
      getXbVar: (key) => {
        if (key.endsWith("summary")) return "主角已抵达守望塔外围。"
        if (key.endsWith("WritingStyle")) return "冷峻克制"
        return undefined
      },
    }

    const res = await assemblePrompt({
      preset,
      overlay,
      card,
      userName: "沈渡",
      personaDescription: "擅长侦察的北方游侠",
      variables: vars,
      virtualScanTexts: [{ text: "当前警报：寒潮", shouldScan: true }],
      chatHistory: [
        { role: "user", content: "我们穿过冰原抵达守望塔。(OOC:测试注释)" },
        { role: "assistant", content: "塔门缓缓开启。" },
        { role: "user", content: "我向白鸦出示信物。" },
      ],
    })

    expect(res.diagnostics.promptOrderCharacterId).toBe(100001)
    expect(res.diagnostics.pos1InjectionsCount).toBe(1)
    expect(res.diagnostics.atDepthWorldInfoCount).toBe(1)
    expect(res.hasTrailingAssistantPrefill).toBe(true)
    expect(res.ejsErrors.length).toBe(0)

    // RP-only switches filtered out by write-mode overlay
    expect(res.appliedPromptIdentifiers).not.toContain("rp_anti_godmod")
    expect(res.appliedPromptIdentifiers).not.toContain("rp_choices")

    // Check xbgetvar soft-link resolved
    const xbMsg = res.messages.find((m) => m.sources?.includes("preset:xb_summary"))
    expect(xbMsg?.content).toContain("主角已抵达守望塔外围。")
    expect(xbMsg?.content).toContain("冷峻克制")

    // Check EJS World Info evaluated in QuickJS WASM (< 75 branch)
    const wiBefore = res.messages.find((m) => m.sources?.includes("marker:worldInfoBefore"))
    expect(wiBefore?.content).toBe("初冬阶段：冰原尚未完全封冻。")

    // Check promptOnly regex stripped OOC from first user message
    const firstUser = res.messages.find((m) => m.sources?.includes("chatHistory[0]"))
    expect(firstUser?.content).toBe("我们穿过冰原抵达守望塔。")

    // Check pos=1 injection_depth=1 landed immediately before the last chatHistory message
    const idxDepth1 = res.messages.findIndex((m) =>
      m.sources?.includes("preset:pos1:in_chat_reminder"),
    )
    const idxLastHist = res.messages.findIndex((m) =>
      m.sources?.includes("chatHistory[2]"),
    )
    expect(idxDepth1).toBeGreaterThan(0)
    expect(idxDepth1).toBe(idxLastHist - 1)

    // Check WI AT_DEPTH=0 triggered by virtualScanTexts & card depth_prompt=0 landed right after last chat message
    const idxWiDepth0 = res.messages.findIndex((m) =>
      m.sources?.some((s) => s.startsWith("wi:depth:")),
    )
    expect(idxWiDepth0).toBeGreaterThan(idxLastHist)

    // Check trailing assistant prefill preserved at end
    expect(res.messages[res.messages.length - 1]).toMatchObject({
      role: "assistant",
      content: "<prose>",
    })
  })

  test("supports squash_system_messages and stripTrailingPrefill for tool-calling turns", async () => {
    const preset = makeSyntheticPreset(true)
    const res = await assemblePrompt({
      preset,
      card: makeCardWithEjsAndDepth(),
      userName: "沈渡",
      chatHistory: [{ role: "user", content: "检查冰原情报。" }],
      stripTrailingPrefill: true,
    })

    expect(res.diagnostics.squashedSystemMessages).toBe(true)
    expect(res.strippedPrefillCount).toBe(1)
    expect(res.hasTrailingAssistantPrefill).toBe(false)
    expect(res.messages[res.messages.length - 1].role).toBe("user")

    // No two consecutive system messages should remain after squashing
    for (let i = 1; i < res.messages.length; i++) {
      expect(
        res.messages[i - 1].role === "system" && res.messages[i].role === "system",
      ).toBe(false)
    }
  })
})
