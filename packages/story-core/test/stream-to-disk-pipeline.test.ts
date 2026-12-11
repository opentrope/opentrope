/**
 * Tests for StreamToDiskPipeline, StackedProseCleaner, and ToolTurnClamper
 * integrated with live @opentrope/story-state & @opentrope/tavern-compat.
 */

import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { StoryStateStore, createDefaultNovelSchema } from "@opentrope/story-state"
import {
  ConcurrentPresetRouter,
  ScopedPromptAssembler,
  StreamToDiskPipeline,
  ToolTurnClamper,
  createStoryStateBridge,
  createTavernCompatBridge,
  type CharacterCardV3Document,
  type LlmGenerationRequest,
  type LlmStreamAdapter,
  type TavernPresetDocument,
} from "../src/index.ts"

function createSamplePreset(): TavernPresetDocument {
  return {
    name: "CreativeNovelPreset",
    temperature: 1.9,
    top_p: 0.96,
    openai_max_tokens: 4096,
    squash_system_messages: false,
    prompts: [
      {
        identifier: "sys",
        name: "Novel System",
        role: "system",
        content: "写出有画面感的网文正文。",
        enabled: true,
      },
      {
        identifier: "chatHistory",
        name: "Chat History",
        marker: true,
        enabled: true,
      },
      {
        identifier: "prefill",
        name: "Opening Prefill",
        role: "assistant",
        content: "冷风掠过屋檐，",
        enabled: true,
      },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: "sys", enabled: true },
          { identifier: "chatHistory", enabled: true },
          { identifier: "prefill", enabled: true },
        ],
      },
    ],
    extensions: {
      regex_scripts: [
        {
          scriptName: "Remove preset watermark",
          findRegex: "/\\[PRESET_NOISE\\]/g",
          replaceString: "",
          placement: [2],
          disabled: false,
        },
      ],
    },
  }
}

describe("StreamToDiskPipeline", () => {
  test("unmounts host tools, streams prose, cleans thinking/status/regex, writes disk, and settles via Logistics", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-s2d-"))
    const store = new StoryStateStore({
      projectRoot: tmpDir,
      initialVariables: createDefaultNovelSchema({
        position: { volume: 1, chapter: 0, story_time: "初冬子夜", scene: "北巷茶肆" },
      }) as unknown as Record<string, never>,
    })

    try {
      const stateBridge = createStoryStateBridge(store)
      const tavernBridge = createTavernCompatBridge()

      let capturedRequest: LlmGenerationRequest | null = null
      const mockLlm: LlmStreamAdapter = {
        async *stream(req) {
          capturedRequest = req
          const chunks = [
            "<thinking>先安排冲突再引出令牌。</thinking>\n",
            "北巷茶肆的油灯忽明忽暗，[PRESET_NOISE]沈青河将粗瓷茶碗重重搁在案上。[CARD_TAG]\n",
            "“把账簿交出来。”对面黑衣人压低声音。\n",
            "<script>alert('bad')</script>\n",
            "===【状态面板】===\n时间：初冬子夜\n地点：北巷茶肆\n生命：95\n===【结束】===\n",
          ]
          for (const delta of chunks) {
            yield { delta }
          }
          yield { delta: "", finishReason: "stop" }
        },
      }

      const router = new ConcurrentPresetRouter({
        bindings: [{ provider_id: "newapi", model_glob: "*gemini*", preset: "creative" }],
        presets: { creative: createSamplePreset() },
      })
      const assembler = new ScopedPromptAssembler({
        presetRouter: router,
        storyState: stateBridge,
        tavernCompat: tavernBridge,
      })
      const pipeline = new StreamToDiskPipeline({
        assembler,
        llm: mockLlm,
        storyState: stateBridge,
        tavernCompat: tavernBridge,
      })

      const card: CharacterCardV3Document = {
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: "沈青河",
          description: "北城掌柜",
          personality: "沉稳机敏",
          scenario: "茶肆对峙",
          first_mes: "茶凉了。",
          mes_example: "",
          extensions: {
            regex_scripts: [
              {
                scriptName: "Remove card tag",
                findRegex: "/\\[CARD_TAG\\]/g",
                replaceString: "",
                placement: [2],
                disabled: false,
              },
            ],
          },
        },
      }

      const streamedDeltas: string[] = []
      let logisticsInvoked = false

      const result = await pipeline.executeChapterDraft({
        bookRoot: tmpDir,
        chapterNumber: 1,
        chapterTitle: "夜雨茶肆",
        providerId: "newapi",
        modelId: "gemini-2.5-pro",
        characterCard: card,
        presetTools: [{ name: "preset_custom_recall", description: "Preset-owned tool" }],
        onChunk: (delta) => streamedDeltas.push(delta),
        logisticsComplete: async (prompt) => {
          logisticsInvoked = true
          // Logistics prompt receives the extracted legacy status block context
          expect(prompt).toContain("状态面板")
          return JSON.stringify({
            patches: [
              { op: "replace", path: "/position/chapter", value: 1 },
              { op: "replace", path: "/position/scene", value: "北巷茶肆密室" },
            ],
            summary: {
              title: "第1章 夜雨茶肆",
              text: "沈青河在北巷茶肆遭遇黑衣人索要账簿，展开对峙。",
              keyFacts: ["黑衣人索要账簿"],
            },
          })
        },
      })

      // 1. Host file tools completely unmounted; high temperature & assistant prefill preserved!
      expect(capturedRequest).not.toBeNull()
      expect(capturedRequest!.hostTools).toEqual([])
      expect(capturedRequest!.presetTools?.length).toBe(1)
      expect(capturedRequest!.sampling.temperature).toBe(1.9)
      expect(capturedRequest!.messages[capturedRequest!.messages.length - 1].role).toBe("assistant")
      expect(streamedDeltas.length).toBeGreaterThan(0)

      // 2. Output deterministically written to `正文/第001章_夜雨茶肆.md`
      expect(result.outputPath).toBe(path.join(tmpDir, "正文", "第001章_夜雨茶肆.md"))
      expect(fs.existsSync(result.outputPath)).toBe(true)
      const onDisk = fs.readFileSync(result.outputPath, "utf-8")

      // 3. Thinking, preset regex noise, card regex noise, <script>, and ===【状态面板】=== ALL stripped!
      expect(onDisk).toContain("## 第1章 夜雨茶肆")
      expect(onDisk).toContain("沈青河将粗瓷茶碗重重搁在案上")
      expect(onDisk).not.toContain("<thinking>")
      expect(onDisk).not.toContain("[PRESET_NOISE]")
      expect(onDisk).not.toContain("[CARD_TAG]")
      expect(onDisk).not.toContain("<script>")
      expect(onDisk).not.toContain("状态面板")
      expect(result.cleaning.extractedLegacyStatusBlocks.length).toBe(1)

      // 4. Dual-track settlement routed to Logistics model & updated state.db variables + summary!
      expect(logisticsInvoked).toBe(true)
      expect(result.settlement?.track).toBe("logistics")
      expect(result.settlement?.appliedPatches).toBe(2)
      expect(result.settlement?.summaryUpdated).toBe(true)

      const updatedVars = await stateBridge.getLatestVariables("main")
      expect((updatedVars.position as Record<string, unknown>).chapter).toBe(1)
      expect((updatedVars.position as Record<string, unknown>).scene).toBe("北巷茶肆密室")
      const recalledSummary = await stateBridge.recallSummaries("main")
      expect(recalledSummary).toContain("黑衣人索要账簿")
    } finally {
      store.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test("tavern turn commits inline <UpdateVariable> zero-latency without Logistics call", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-s2d-tav-"))
    const store = new StoryStateStore({
      projectRoot: tmpDir,
      initialVariables: { stat_data: { 好感: 10, 地点: "长街" } },
    })

    try {
      const stateBridge = createStoryStateBridge(store)
      const router = new ConcurrentPresetRouter({
        bindings: [{ provider_id: "zhipu", model_glob: "*glm*", preset: "rp" }],
        presets: { rp: createSamplePreset() },
      })
      const assembler = new ScopedPromptAssembler({
        presetRouter: router,
        storyState: stateBridge,
      })

      const mockLlm: LlmStreamAdapter = {
        async *stream() {
          yield {
            delta:
              '对方轻笑一声，递过半块玉佩。\n<UpdateVariable>[{"op":"replace","path":"/stat_data/好感","value":25}]</UpdateVariable>',
          }
        },
      }

      const pipeline = new StreamToDiskPipeline({
        assembler,
        llm: mockLlm,
        storyState: stateBridge,
      })

      let logisticsCalled = false
      const res = await pipeline.executeTavernTurn({
        branchId: "main",
        providerId: "zhipu",
        modelId: "glm-4.7",
        userInput: "我接过玉佩道谢。",
        logisticsComplete: async () => {
          logisticsCalled = true
          return "{}"
        },
      })

      expect(logisticsCalled).toBe(false)
      expect(res.settlement?.track).toBe("inline")
      expect(res.settlement?.appliedPatches).toBe(1)
      expect(res.cleanedProse).not.toContain("<UpdateVariable>")
      const vars = await stateBridge.getLatestVariables("main")
      expect((vars.stat_data as Record<string, unknown>).好感).toBe(25)
    } finally {
      store.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe("ToolTurnClamper", () => {
  const clamper = new ToolTurnClamper({ maxTemperature: 0.3, maxTopP: 0.9 })

  test("clamps high temperature and strips trailing assistant prefills on tool-calling turns", () => {
    const messages = [
      { role: "system" as const, content: "You are story-explorer." },
      { role: "user" as const, content: "Query foreshadowing list." },
      { role: "assistant" as const, content: "Prefill part 1" },
      { role: "assistant" as const, content: "Prefill part 2" },
    ]

    const clamped = clamper.clamp(messages, { temperature: 2.0, top_p: 0.99 })
    expect(clamped.sampling.temperature).toBe(0.3)
    expect(clamped.sampling.top_p).toBe(0.9)
    expect(clamped.messages.length).toBe(2)
    expect(clamped.messages[clamped.messages.length - 1].role).toBe("user")
    expect(clamped.audit.temperatureClamped).toBe(true)
    expect(clamped.audit.strippedPrefillCount).toBe(2)
    expect(clamped.audit.strippedPrefills).toEqual(["Prefill part 1", "Prefill part 2"])
  })
})
