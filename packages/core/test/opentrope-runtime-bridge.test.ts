import { afterEach, describe, expect, test } from "bun:test"
import { Effect, Layer, Scope } from "effect"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { Message, SystemPart } from "@opencode/ai/effect"
import { BUILTIN_SKILLS, BUILTIN_SUBAGENTS, createMinimalPng, encodeCardToPng } from "./opentrope-test-helpers.js"
import { Agent } from "../src/agent.js"
import { Config } from "../src/config.js"
import { loadOpenTropeBuiltinSkills } from "../src/config/plugin/skill.js"
import { Location } from "../src/location.js"
import { PluginInternal } from "../src/plugin/internal.js"
import { Skill } from "../src/skill.js"
import {
  OpenCodeLlmAdapter,
  OpenTropeHooks,
  OpenTropeStoryPlugin,
  STORY_HOOK_ID,
  applyCreativeTurnToSessionContext,
  createOpenCodeLlmAdapter,
  createOpenTropeStoryHookHandlers,
  formatModelKey,
  importStoryCards,
  importStoryPreset,
  initStoryWorkspace,
  mergeOpenTropeConfig,
  normalizeProtocolBaseURL,
  parseModelKey,
  registerOpenTropeSubagents,
  type MutableSessionHookView,
} from "../src/opentrope.js"
import { AbsolutePath } from "../src/schema.js"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  OpenTropeHooks.clear()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function sseResponse(frames: string[], status = 200): Response {
  const body = frames.join("")
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  })
}

describe("OpenTrope Core Runtime Bridge — Builtin Skills, 7 Subagents & Live Hooks", () => {
  test("PluginInternal registers OpenTropeStoryPlugin alongside OpenTropeModesPlugin", async () => {
    const pluginSource = fs.readFileSync(path.resolve(import.meta.dir, "../src/plugin/internal.ts"), "utf-8")
    expect(pluginSource).toContain("OpenTropeModesPlugin.Plugin")
    expect(pluginSource).toContain("OpenTropeStoryPlugin.Plugin")
    expect(typeof PluginInternal.list).toBe("function")
  })

  test("loadOpenTropeBuiltinSkills discovers all 14 oh-story + OpenTrope overlay skills", () => {
    const skills = loadOpenTropeBuiltinSkills()
    const ids = skills.map((s) => String(s.id)).sort()
    expect(ids).toEqual(Object.keys(BUILTIN_SKILLS).sort())
    expect(skills.length).toBe(14)

    const longWrite = skills.find((s) => String(s.id) === "story-long-write")
    expect(longWrite).toBeDefined()
    expect(String(longWrite!.path).endsWith("SKILL.md")).toBe(true)
    expect(longWrite!.content.length).toBeGreaterThan(200)
    expect(longWrite!.content).toContain("opentrope-overlay")
  })

  test("registerOpenTropeSubagents registers all 7 subagents with slot-resolved providerID/modelID and permissions", () => {
    const agents = new Map<string, Agent.Info>()
    const editor: Agent.Editor = {
      list: () => Array.from(agents.values()) as unknown as ReturnType<Agent.Editor["list"]>,
      get: (id) => agents.get(String(id)) as unknown as ReturnType<Agent.Editor["get"]>,
      default: () => {},
      update: (id, fn) => {
        const key = String(id)
        const current = agents.get(key) ?? Agent.Info.default(id)
        agents.set(key, current)
        fn(current as unknown as Parameters<typeof fn>[0])
      },
      remove: (id) => {
        agents.delete(String(id))
      },
    }

    const otConfig = mergeOpenTropeConfig([])
    const configured = {
      ...otConfig,
      models: {
        main: { providerID: "newapi", model: "glm-5" },
        planner: { providerID: "newapi", model: "deepseek-reasoner" },
        logistics: { providerID: "newapi-gemini", model: "gemini-flash-latest" },
      },
    }

    registerOpenTropeSubagents(editor, { otConfig: configured })

    const registeredIds = Array.from(agents.keys()).sort()
    expect(registeredIds).toEqual(Object.keys(BUILTIN_SUBAGENTS).sort())
    expect(registeredIds.length).toBe(7)

    // Verify 3-tier providerID/modelID slot resolution
    const writer = agents.get("narrative-writer")!
    expect(writer.mode).toBe("subagent")
    expect(String(writer.model?.providerID)).toBe("newapi")
    expect(String(writer.model?.id)).toBe("glm-5")

    const architect = agents.get("story-architect")!
    expect(String(architect.model?.providerID)).toBe("newapi")
    expect(String(architect.model?.id)).toBe("deepseek-reasoner")
    expect(architect.permissions.some((p) => p.action === "edit" && p.resource === "正文/**" && p.effect === "deny")).toBe(
      true,
    )

    const researcher = agents.get("story-researcher")!
    expect(String(researcher.model?.providerID)).toBe("newapi")
    expect(String(researcher.model?.id)).toBe("deepseek-reasoner")

    const checker = agents.get("consistency-checker")!
    expect(String(checker.model?.providerID)).toBe("newapi-gemini")
    expect(String(checker.model?.id)).toBe("gemini-flash-latest")
    expect(checker.permissions.some((p) => p.action === "write" && p.effect === "deny")).toBe(true)
    expect(checker.system && checker.system.length > 100).toBe(true)
  })

  test("OpenTropeStoryPlugin registers live hooks on OpenTropeHookRegistry and cleans up on scope close", async () => {
    const dir = makeTempDir("ot-story-plugin-")
    const addedSkills: Skill.Info[] = []
    const addedAgents: string[] = []

    const scope = Effect.runSync(Scope.make())
    try {
      const mockConfig = Config.Service.of({
        entries: () => Effect.succeed([]),
        changes: () => {
          throw new Error("unused")
        },
      } as unknown as Config.Interface)

      const mockLocation = Location.Service.of({
        directory: AbsolutePath.make(dir),
        project: { id: "p1", directory: AbsolutePath.make(dir) },
      } as unknown as Location.Interface)

      const mockSkill = Skill.Service.of({
        transform: (fn: (editor: Skill.Editor) => void) =>
          Effect.sync(() => {
            fn({
              list: () => [],
              get: () => undefined,
              add: (skill) => {
                addedSkills.push(skill as Skill.Info)
              },
              update: () => {},
              remove: () => {},
              resolve: () => {},
            })
          }),
        reload: () => Effect.void,
      } as unknown as Skill.Interface)

      const mockHost = {
        agent: {
          list: () => Effect.succeed([]),
          transform: (fn: (editor: Agent.Editor) => void) =>
            Effect.sync(() => {
              fn({
                list: () => [],
                get: () => undefined,
                default: () => {},
                update: (id, updater) => {
                  const info = Agent.Info.default(id)
                  updater(info as unknown as Parameters<typeof updater>[0])
                  addedAgents.push(String(id))
                },
                remove: () => {},
              })
            }),
          reload: () => Effect.void,
        },
        event: {
          subscribe: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) }),
        },
      }

      const layer = Layer.mergeAll(
        Layer.succeed(Config.Service, mockConfig),
        Layer.succeed(Location.Service, mockLocation),
        Layer.succeed(Skill.Service, mockSkill),
      )

      // Provide a non-terminating empty Stream for ctx.event.subscribe
      const { Stream } = await import("effect")
      mockHost.event.subscribe = () => Stream.never as never

      await Effect.runPromise(
        OpenTropeStoryPlugin.effect(mockHost as never).pipe(
          Effect.provide(layer),
          Effect.provideService(Scope.Scope, scope),
        ),
      )

      expect(OpenTropeHooks.list()).toContain(`${STORY_HOOK_ID}:${dir}`)
      expect(addedAgents.sort()).toEqual(Object.keys(BUILTIN_SUBAGENTS).sort())
      expect(addedSkills.map((s) => String(s.id)).sort()).toEqual(Object.keys(BUILTIN_SKILLS).sort())
    } finally {
      await Effect.runPromise(Scope.close(scope, Effect.runSyncExit(Effect.void)))
    }

    expect(OpenTropeHooks.list().length).toBe(0)
  })

  test("live hooks execute scoped prompt assembly & Stream-to-Disk tool unmounting, while keeping objective subagents exempt", async () => {
    const dir = makeTempDir("ot-live-hooks-")
    await initStoryWorkspace({ dir, title: "青云问道", genre: "玄幻", protagonistName: "林默" })

    const syntheticCard = {
      spec: "chara_card_v3" as const,
      spec_version: "3.0" as const,
      data: {
        name: "苏晚晴",
        description: "青云宗首席剑修，性情冷峻。",
        personality: "外冷内热",
        scenario: "宗门试炼前夜",
        first_mes: "苏晚晴收剑入鞘，淡淡看向{{user}}。",
        mes_example: "",
        creator_notes: "",
        system_prompt: "",
        post_history_instructions: "",
        alternate_greetings: [],
        tags: ["xianxia"],
        creator: "test",
        character_version: "1.0",
        extensions: {},
        character_book: {
          name: "青云设定",
          entries: [
            {
              id: 1,
              keys: ["玄铁剑", "试炼"],
              comment: "[rule] 试炼剑律",
              content: "【世界书命中】青云宗试炼严禁私斗，违者逐出山门。",
              constant: false,
              insertion_order: 10,
              enabled: true,
              position: "before_char",
            },
          ],
        },
      },
    }
    const pngBytes = encodeCardToPng(createMinimalPng(), syntheticCard as never)
    const pngPath = path.join(dir, "fixture.png")
    fs.writeFileSync(pngPath, pngBytes)
    await importStoryCards({ dir, files: [pngPath], protagonistName: "林默" })

    const preset = {
      name: "TestNovelPreset",
      temperature: 1.15,
      top_p: 0.92,
      openai_max_tokens: 4096,
      prompts: [
        { identifier: "main", name: "Main", role: "system", content: "【预设系统】保持高密网文节奏。", enabled: true },
        { identifier: "worldInfoBefore", name: "WI Before", marker: true, enabled: true },
        { identifier: "charDescription", name: "Char Desc", marker: true, enabled: true },
        { identifier: "chatHistory", name: "Chat History", marker: true, enabled: true },
        {
          identifier: "rp_only_choices",
          name: "Interactive Choice Buttons",
          role: "system",
          content: "每次回复末尾必须给出三个互动选项供{{user}}选择。",
          enabled: true,
        },
      ],
      prompt_order: [
        {
          character_id: 100001,
          order: [
            { identifier: "main", enabled: true },
            { identifier: "worldInfoBefore", enabled: true },
            { identifier: "charDescription", enabled: true },
            { identifier: "chatHistory", enabled: true },
            { identifier: "rp_only_choices", enabled: true },
          ],
        },
      ],
    }
    const importedPreset = await importStoryPreset({
      dir,
      presetJson: preset,
      fileName: "test-novel.preset.json",
      providerId: "newapi",
      modelGlob: "*glm*",
    })

    const unregister = OpenTropeHooks.register(
      "test-story",
      createOpenTropeStoryHookHandlers({ getDirectory: () => dir }),
    )
    try {
      // 1. Creative narrative-writer turn -> mounts preset + WorldInfo + unmounts host file tools
      const transformed = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "s1",
        agentID: "narrative-writer",
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        activeSkills: ["story-long-write"],
        presetBinding: importedPreset.binding,
        system: ["Base host prompt"],
        messages: [Message.make({ role: "user", content: "请写林默携玄铁剑参加试炼的场景。" })],
      })
      expect(transformed?.applyPreset).toBe(true)
      const combinedSystem = (transformed?.system ?? []).join("\n")
      expect(combinedSystem).toContain("【预设系统】")
      expect(combinedSystem).toContain("【世界书命中】青云宗试炼严禁私斗")
      // Write-mode overlay automatically strips RP-only choice buttons!
      expect(combinedSystem).not.toContain("三个互动选项")

      const directive = await OpenTropeHooks.runBeforeCreativeGeneration({
        sessionID: "s1",
        agentID: "narrative-writer",
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        presetBinding: importedPreset.binding,
        hasHostTools: true,
      })
      expect(directive?.streamToDisk).toBe(true)
      expect(directive?.unmountHostTools).toBe(true)
      expect(directive?.samplingOverrides?.temperature).toBe(1.15)

      const sessionView: MutableSessionHookView = {
        system: [SystemPart.make("Base")],
        messages: [],
        tools: {
          read: { description: "read", input: {} },
          write: { description: "write", input: {} },
          edit: { description: "edit", input: {} },
          patch: { description: "patch", input: {} },
        },
        options: {},
      }
      applyCreativeTurnToSessionContext(sessionView, directive!)
      expect(Object.keys(sessionView.tools)).toEqual(["read"])
      expect(sessionView.options.temperature).toBe(1.15)

      // 2. Objective subagent (consistency-checker) -> completely exempt from Tavern preset
      const exemptTransform = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "s2",
        agentID: "consistency-checker",
        mode: "write",
        providerID: "newapi-gemini",
        modelID: "gemini-flash-latest",
        activeSkills: ["story-long-write"],
        presetBinding: importedPreset.binding,
        system: ["Audit facts"],
        messages: [Message.make({ role: "user", content: "Check timeline" })],
      })
      expect(exemptTransform).toBeUndefined()

      const exemptDirective = await OpenTropeHooks.runBeforeCreativeGeneration({
        sessionID: "s2",
        agentID: "consistency-checker",
        mode: "write",
        providerID: "newapi-gemini",
        modelID: "gemini-flash-latest",
        hasHostTools: true,
      })
      expect(exemptDirective?.streamToDisk).toBe(false)
      expect(exemptDirective?.stripTrailingPrefill).toBe(true)
    } finally {
      unregister()
    }
  })

  test("isolates hooks per workspace directory when multiple workspaces share OpenTropeHookRegistry", async () => {
    const dirA = makeTempDir("ot-multi-ws-a-")
    const dirB = makeTempDir("ot-multi-ws-b-")
    const dirC = makeTempDir("ot-multi-ws-c-")

    await initStoryWorkspace({ dir: dirA, title: "星海远征", genre: "科幻", protagonistName: "陈启" })
    await initStoryWorkspace({ dir: dirB, title: "九幽剑途", genre: "仙侠", protagonistName: "顾寒" })

    const presetA = await importStoryPreset({
      dir: dirA,
      fileName: "scifi.preset.json",
      presetJson: {
        name: "SciFiPresetA",
        temperature: 1.11,
        prompts: [
          { identifier: "main", name: "MainA", role: "system", content: "【工作区A专属预设：硬核星际航行】", enabled: true },
          { identifier: "chatHistory", name: "Chat", marker: true, enabled: true },
        ],
        prompt_order: [
          {
            character_id: 100001,
            order: [
              { identifier: "main", enabled: true },
              { identifier: "chatHistory", enabled: true },
            ],
          },
        ],
      },
    })

    const presetB = await importStoryPreset({
      dir: dirB,
      fileName: "xianxia.preset.json",
      presetJson: {
        name: "XianxiaPresetB",
        temperature: 1.77,
        prompts: [
          { identifier: "main", name: "MainB", role: "system", content: "【工作区B专属预设：古典御剑斩妖】", enabled: true },
          { identifier: "chatHistory", name: "Chat", marker: true, enabled: true },
        ],
        prompt_order: [
          {
            character_id: 100001,
            order: [
              { identifier: "main", enabled: true },
              { identifier: "chatHistory", enabled: true },
            ],
          },
        ],
      },
    })

    const unregisterA = OpenTropeHooks.register(
      `${STORY_HOOK_ID}:${dirA}`,
      createOpenTropeStoryHookHandlers({ getDirectory: () => dirA }),
    )
    const unregisterB = OpenTropeHooks.register(
      `${STORY_HOOK_ID}:${dirB}`,
      createOpenTropeStoryHookHandlers({ getDirectory: () => dirB }),
    )

    try {
      const transformA = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "sa",
        agentID: "narrative-writer",
        directory: dirA,
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        activeSkills: ["story-long-write"],
        presetBinding: presetA.binding,
        system: ["Host A"],
        messages: [Message.make({ role: "user", content: "写跃迁引擎点火" })],
      })
      const systemA = (transformA?.system ?? []).join("\n")
      expect(systemA).toContain("【工作区A专属预设：硬核星际航行】")
      expect(systemA).not.toContain("【工作区B专属预设：古典御剑斩妖】")

      const directiveA = await OpenTropeHooks.runBeforeCreativeGeneration({
        sessionID: "sa",
        agentID: "narrative-writer",
        directory: dirA,
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        presetBinding: presetA.binding,
        hasHostTools: true,
      })
      expect(directiveA?.samplingOverrides?.temperature).toBe(1.11)

      const transformB = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "sb",
        agentID: "narrative-writer",
        directory: dirB,
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        activeSkills: ["story-long-write"],
        presetBinding: presetB.binding,
        system: ["Host B"],
        messages: [Message.make({ role: "user", content: "写剑冢试炼" })],
      })
      const systemB = (transformB?.system ?? []).join("\n")
      expect(systemB).toContain("【工作区B专属预设：古典御剑斩妖】")
      expect(systemB).not.toContain("【工作区A专属预设：硬核星际航行】")

      const directiveB = await OpenTropeHooks.runBeforeCreativeGeneration({
        sessionID: "sb",
        agentID: "narrative-writer",
        directory: dirB,
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        presetBinding: presetB.binding,
        hasHostTools: true,
      })
      expect(directiveB?.samplingOverrides?.temperature).toBe(1.77)

      // Unregistered third workspace C receives neither A nor B
      const transformC = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "sc",
        agentID: "narrative-writer",
        directory: dirC,
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        activeSkills: ["story-long-write"],
        system: ["Host C"],
        messages: [Message.make({ role: "user", content: "Plain turn" })],
      })
      expect(transformC).toBeUndefined()

      const directiveC = await OpenTropeHooks.runBeforeCreativeGeneration({
        sessionID: "sc",
        agentID: "narrative-writer",
        directory: dirC,
        mode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        hasHostTools: true,
      })
      expect(directiveC).toBeUndefined()
    } finally {
      unregisterA()
      unregisterB()
    }
  })
})

describe("OpenCodeLlmAdapter — providerID/modelID, 3 Protocols, Slots & Retry", () => {
  test("enforces providerID/modelID key format and normalizes protocol baseURLs", () => {
    expect(parseModelKey("newapi/glm-5")).toEqual({
      providerID: "newapi",
      modelID: "glm-5",
      key: "newapi/glm-5",
    })
    expect(parseModelKey("newapi-gemini/gemini-flash-latest")).toEqual({
      providerID: "newapi-gemini",
      modelID: "gemini-flash-latest",
      key: "newapi-gemini/gemini-flash-latest",
    })
    expect(() => parseModelKey("glm-5")).toThrow(/providerID\/modelID/)
    expect(formatModelKey("newapi", "glm-5")).toBe("newapi/glm-5")

    expect(normalizeProtocolBaseURL("https://relay.example.com", "openai-compatible")).toBe(
      "https://relay.example.com/v1",
    )
    expect(normalizeProtocolBaseURL("https://relay.example.com", "openai-responses")).toBe(
      "https://relay.example.com/v1",
    )
    expect(normalizeProtocolBaseURL("https://relay.example.com/v1/responses", "openai-responses")).toBe(
      "https://relay.example.com/v1",
    )
    expect(normalizeProtocolBaseURL("https://relay.example.com", "google")).toBe(
      "https://relay.example.com/v1beta",
    )
  })

  test("streams across OpenAI Chat (/v1), OpenAI Responses (/v1/responses), and Google Gemini (/v1beta) with 429/503 retry", async () => {
    const seenUrls: string[] = []
    let geminiAttempts = 0

    const mockFetch: typeof globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
      seenUrls.push(url)

      if (url.includes("/v1/chat/completions")) {
        return sseResponse([
          'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"glm-5","choices":[{"index":0,"delta":{"role":"assistant","content":"霜雪"},"finish_reason":null}]}\n\n',
          'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"glm-5","choices":[{"index":0,"delta":{"content":"落剑锋。"},"finish_reason":"stop"}]}\n\n',
          "data: [DONE]\n\n",
        ])
      }

      if (url.includes("/v1/responses")) {
        return sseResponse([
          'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}\n\n',
          'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"id":"msg_1","type":"message","role":"assistant","status":"in_progress","content":[]}}\n\n',
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","item_id":"msg_1","output_index":0,"content_index":0,"delta":"青云试炼开幕。"}\n\n',
          'event: response.output_item.done\ndata: {"type":"response.output_item.done","output_index":0,"item":{"id":"msg_1","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"青云试炼开幕。"}]}}\n\n',
          'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","status":"completed","output":[]}}\n\n',
        ])
      }

      if (url.includes("/v1beta/models/gemini-flash-latest:streamGenerateContent")) {
        geminiAttempts += 1
        if (geminiAttempts === 1) {
          return new Response(JSON.stringify({ error: { code: 429, message: "Rate limit exceeded" } }), {
            status: 429,
            headers: { "Content-Type": "application/json" },
          })
        }
        if (geminiAttempts === 2) {
          return new Response("upstream temporarily unavailable", { status: 503 })
        }
        return sseResponse([
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"{\\"patches\\":[],\\"summary\\":{\\"text\\":\\"本章完成试炼开场\\"}}"}]},"finishReason":"STOP"}]}\n\n',
        ])
      }

      return new Response("Not Found", { status: 404 })
    }) as typeof globalThis.fetch

    const retries: string[] = []
    const adapter: OpenCodeLlmAdapter = createOpenCodeLlmAdapter({
      fetch: mockFetch,
      providers: {
        "test-openai": {
          protocol: "openai-compatible",
          baseURL: "https://mock-relay.local",
          apiKey: "test-key",
        },
        "test-responses": {
          protocol: "openai-responses",
          baseURL: "https://mock-relay.local/v1/responses",
          apiKey: "test-key",
        },
        "test-gemini": {
          protocol: "google",
          baseURL: "https://mock-relay.local",
          apiKey: "test-key",
        },
      },
      slots: {
        main: "test-openai/glm-5",
        planner: "test-responses/glm-5",
        logistics: "test-gemini/gemini-flash-latest",
      },
      retry: {
        maxRetries: 4,
        baseDelayMs: 5,
        maxDelayMs: 20,
        jitterRatio: 0,
        onRetry: (info) => retries.push(`${info.attempt}:${info.reason}`),
      },
    })

    try {
      // 1. OpenAI Chat Completions (/v1) via main slot
      const mainOut = await adapter.customPolisher("请润色一段正文")
      expect(mainOut).toBe("霜雪落剑锋。")

      // 2. OpenAI Responses (/v1/responses) via planner slot
      const planOut = await adapter.llmDistiller("请提炼细纲")
      expect(planOut).toBe("青云试炼开幕。")

      // 3. Google Gemini (/v1beta) via logistics slot with 429 + 503 retry recovery
      const logOut = await adapter.logisticsComplete("请结算变量")
      expect(logOut).toContain("本章完成试炼开场")
      expect(geminiAttempts).toBe(3)
      expect(retries.length).toBe(2)

      expect(seenUrls.some((u) => u.includes("/v1/chat/completions"))).toBe(true)
      expect(seenUrls.some((u) => u.includes("/v1/responses"))).toBe(true)
      expect(seenUrls.some((u) => u.includes("/v1beta/models/gemini-flash-latest:streamGenerateContent"))).toBe(true)
    } finally {
      await adapter.dispose()
    }
  })

  test("SubagentReviewRunner routes reviewers to their assigned slots and parses JSON findings", async () => {
    const routedModels: string[] = []
    const mockFetch: typeof globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string }
      routedModels.push(String(parsed.model ?? ""))
      const payload = JSON.stringify([
        {
          severity: "S2",
          category: "consistency",
          location: "ch1.md:3",
          evidence: "昨日剑断，今日无损",
          issue: "道具状态前后矛盾",
          fix: "补充修剑或换剑交代",
        },
      ])
      return sseResponse([
        `data: {"id":"r1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":${JSON.stringify(payload)}},"finish_reason":"stop"}]}\n\n`,
        "data: [DONE]\n\n",
      ])
    }) as typeof globalThis.fetch

    const dir = makeTempDir("ot-review-")
    const chapterFile = path.join(dir, "ch1.md")
    fs.writeFileSync(chapterFile, "## 第1章 试炼\n昨日剑断，今日无损。\n", "utf-8")

    const adapter = createOpenCodeLlmAdapter({
      fetch: mockFetch,
      providers: {
        newapi: { protocol: "openai-compatible", baseURL: "https://mock-relay.local/v1", apiKey: "k" },
      },
      slots: {
        main: "newapi/glm-5",
        planner: "newapi/planner-model",
        logistics: "newapi/logistics-model",
      },
    })

    try {
      const runner = adapter.createSubagentReviewRunner()
      const findings = await runner("consistency-checker", [chapterFile], "Checking chapter 1")
      expect(findings.length).toBe(1)
      expect(findings[0]?.severity).toBe("S2")
      expect(findings[0]?.reviewer).toBe("consistency-checker")
      expect(routedModels).toEqual(["logistics-model"])
    } finally {
      await adapter.dispose()
    }
  })
})
