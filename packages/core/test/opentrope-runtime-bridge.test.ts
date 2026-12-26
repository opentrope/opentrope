import { afterEach, describe, expect, test } from "bun:test"
import { Effect, Layer, Scope } from "effect"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { Message, ReasoningPart, SystemPart, TextPart, ToolCallPart, ToolResultPart } from "@opencode/ai/effect"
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
  getStorySwitches,
  hasStructuredMessageParts,
  importStoryCards,
  importStoryPreset,
  inheritOpenTropeSessionMetadata,
  initStoryWorkspace,
  loadWorkspaceRuntimeAssets,
  mergeOpenTropeConfig,
  normalizeProtocolBaseURL,
  parseModelKey,
  readOpenTropeSessionMetadata,
  registerOpenTropeSubagents,
  updateStorySwitchOverlay,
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

  test("loadOpenTropeBuiltinSkills discovers all 13 oh-story + OpenTrope overlay skills", () => {
    const skills = loadOpenTropeBuiltinSkills()
    const ids = skills.map((s) => String(s.id)).sort()
    expect(ids).toEqual(Object.keys(BUILTIN_SKILLS).sort())
    expect(skills.length).toBe(13)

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

      // 2. Inheriting subagent (consistency-checker under write) mounts preset in Tool-Safe mode;
      //    isolated build mode (`build_preset: "off"`) stays completely exempt.
      const inheritingTransform = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "s2",
        agentID: "consistency-checker",
        mode: "write",
        rootMode: "write",
        sessionKind: "subagent",
        providerID: "newapi-gemini",
        modelID: "gemini-flash-latest",
        activeSkills: ["story-long-write"],
        presetBinding: importedPreset.binding,
        system: ["Audit facts"],
        messages: [Message.make({ role: "user", content: "Check timeline" })],
      })
      expect(inheritingTransform?.applyPreset).toBe(true)
      expect(inheritingTransform?.mode).toBe("tool-safe")
      expect(inheritingTransform?.appendSystem?.length).toBeGreaterThan(0)
      expect(inheritingTransform?.messages).toBeUndefined()

      const buildOffTransform = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "s-build-off",
        agentID: "build",
        mode: "build",
        rootMode: "build",
        buildPreset: "off",
        providerID: "newapi-gemini",
        modelID: "gemini-flash-latest",
        activeSkills: [],
        presetBinding: importedPreset.binding,
        system: ["Run tsc"],
        messages: [Message.make({ role: "user", content: "Fix type errors" })],
      })
      expect(buildOffTransform).toBeUndefined()

      const toolSafeDirective = await OpenTropeHooks.runBeforeCreativeGeneration({
        sessionID: "s2",
        agentID: "consistency-checker",
        mode: "write",
        rootMode: "write",
        sessionKind: "subagent",
        providerID: "newapi-gemini",
        modelID: "gemini-flash-latest",
        hasHostTools: true,
      })
      expect(toolSafeDirective?.streamToDisk).toBe(false)
      expect(toolSafeDirective?.executionMode).toBe("tool-safe")
      expect(toolSafeDirective?.stripTrailingPrefill).toBe(true)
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

  test("preserves tool calls, reasoning, media parts on Tool-Safe turns and respects build_preset off/light/full", async () => {
    const dir = makeTempDir("ot-tool-safe-")
    await initStoryWorkspace({ dir, title: "暗巷", genre: "悬疑", protagonistName: "林深" })
    fs.writeFileSync(
      path.join(dir, "设定", "文风.md"),
      "# 文风标准\n\n总体要求。\n\n## 节奏控制\n短促冷硬。\n\n## 禁区清单\n不要使用网络热词。\n",
      "utf-8",
    )

    const imported = await importStoryPreset({
      dir,
      fileName: "tool-safe.preset.json",
      presetJson: {
        name: "ToolSafePreset",
        temperature: 1.5,
        prompts: [
          { identifier: "main", name: "Main", role: "system", content: "【核心文风帧】冷峻悬疑。", enabled: true },
          { identifier: "chatHistory", name: "Chat", marker: true, enabled: true },
          { identifier: "prefill", name: "Prefill", role: "assistant", content: "夜色微凉，", enabled: true },
        ],
        prompt_order: [
          {
            character_id: 100001,
            order: [
              { identifier: "main", enabled: true },
              { identifier: "chatHistory", enabled: true },
              { identifier: "prefill", enabled: true },
            ],
          },
        ],
        extensions: {
          regex_scripts: [
            {
              id: "r_strip",
              scriptName: "Strip debug",
              findRegex: "/\\[DBG\\]/g",
              replaceString: "",
              placement: [2],
              disabled: false,
            },
          ],
        },
      },
    })

    const toolChainMessages = [
      Message.make({ role: "user", content: "请读取大纲后继续检查。" }),
      Message.make({
        role: "assistant",
        content: [
          ReasoningPart.make("Thinking before calling read tool"),
          ToolCallPart.make({ id: "call_1", name: "read", input: { filePath: "大纲/总纲.md" } }),
        ],
      }),
      Message.make({
        role: "tool",
        content: [ToolResultPart.make({ id: "call_1", name: "read", result: "第一章细纲" })],
      }),
    ]
    expect(hasStructuredMessageParts(toolChainMessages)).toBe(true)

    const unregister = OpenTropeHooks.register(
      `${STORY_HOOK_ID}:${dir}`,
      createOpenTropeStoryHookHandlers({ getDirectory: () => dir }),
    )

    try {
      // narrative-writer WITH active tool calls MUST drop to tool-safe and preserve all tool/reasoning parts!
      const toolTransformed = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "s-tool",
        agentID: "narrative-writer",
        directory: dir,
        mode: "write",
        rootMode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        activeSkills: ["story-long-write"],
        presetBinding: imported.binding,
        hasHostTools: true,
        hasStructuredMessages: true,
        system: ["Host Agent Prompt"],
        messages: toolChainMessages,
      })
      expect(toolTransformed?.mode).toBe("tool-safe")
      expect(toolTransformed?.messages).toBeUndefined()
      expect(toolTransformed?.appendSystem?.join("\n")).toContain("【核心文风帧】冷峻悬疑")
      expect(toolTransformed?.appendSystem?.join("\n")).not.toContain("夜色微凉，")

      const toolDirective = await OpenTropeHooks.runBeforeCreativeGeneration({
        sessionID: "s-tool",
        agentID: "narrative-writer",
        directory: dir,
        mode: "write",
        rootMode: "write",
        providerID: "newapi",
        modelID: "glm-5",
        presetBinding: imported.binding,
        hasHostTools: true,
        hasStructuredMessages: true,
      })
      expect(toolDirective?.streamToDisk).toBe(false)
      expect(toolDirective?.executionMode).toBe("tool-safe")

      const sessionView: MutableSessionHookView = {
        system: [SystemPart.make("Host Agent Prompt")],
        messages: [...toolChainMessages],
        tools: { read: { description: "read", input: {} }, edit: { description: "edit", input: {} } },
        options: { temperature: 1.5 },
      }
      applyCreativeTurnToSessionContext(sessionView, {
        ...toolDirective!,
        appendSystem: toolTransformed?.appendSystem,
      })
      expect(sessionView.system.length).toBeGreaterThan(1)
      expect(sessionView.messages.length).toBe(3)
      expect(sessionView.messages[1]?.content).toEqual(toolChainMessages[1]!.content)
      expect(sessionView.messages[2]?.role).toBe("tool")
      expect(Object.keys(sessionView.tools)).toEqual(["read", "edit"])
      expect(sessionView.options.temperature).toBe(0.7)

      // build mode with buildPreset="light" mounts filtered 文风.md ONLY, skipping preset content
      await updateStorySwitchOverlay({
        dir,
        mode: "build",
        presetId: imported.presetId,
        styleSectionOverrides: { "h2:禁区清单": false },
      })
      const buildLight = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "s-build-light",
        agentID: "build",
        directory: dir,
        mode: "build",
        rootMode: "build",
        buildPreset: "light",
        providerID: "newapi",
        modelID: "glm-5",
        activeSkills: [],
        presetBinding: imported.binding,
        hasHostTools: true,
        system: ["Engineering Base"],
        messages: [Message.make({ role: "user", content: [TextPart.make("Check script formatting")] })],
      })
      expect(buildLight?.mode).toBe("light")
      expect(buildLight?.appendSystem?.join("\n")).toContain("短促冷硬")
      expect(buildLight?.appendSystem?.join("\n")).not.toContain("不要使用网络热词")
      expect(buildLight?.appendSystem?.join("\n")).not.toContain("【核心文风帧】")

      // build mode with buildPreset="full" mounts bound preset in tool-safe mode
      const buildFull = await OpenTropeHooks.runTransformScopedPrompt({
        sessionID: "s-build-full",
        agentID: "build",
        directory: dir,
        mode: "build",
        rootMode: "build",
        buildPreset: "full",
        providerID: "newapi",
        modelID: "glm-5",
        activeSkills: [],
        presetBinding: imported.binding,
        hasHostTools: true,
        system: ["Engineering Base"],
        messages: [Message.make({ role: "user", content: "Inspect prose helper" })],
      })
      expect(buildFull?.mode).toBe("tool-safe")
      expect(buildFull?.appendSystem?.join("\n")).toContain("【核心文风帧】冷峻悬疑")
    } finally {
      unregister()
    }
  })

  test("inherits 2-level subagent metadata and migrates v1->v2 overlays with global defaults", async () => {
    const dir = makeTempDir("ot-overlay-v2-")
    const configDir = makeTempDir("ot-cfg-")
    const prevConfigEnv = process.env.OPENTROPE_CONFIG_DIR
    process.env.OPENTROPE_CONFIG_DIR = configDir

    try {
      await initStoryWorkspace({ dir, title: "雾港", genre: "都市", protagonistName: "陆沉" })
      fs.writeFileSync(
        path.join(dir, "设定", "文风.md"),
        "# 雾港文风\n\n## 口吻\n第一人称冷静口吻。\n",
        "utf-8",
      )
      await importStoryPreset({
        dir,
        fileName: "fog.preset.json",
        presetJson: {
          name: "FogPreset",
          prompts: [
            { identifier: "main", name: "Main", role: "system", content: "雾港主体提示词", enabled: true },
            { identifier: "anti_rp", name: "防抢话", role: "system", content: "防抢话：禁止替{{user}}说话", enabled: true },
            { identifier: "chatHistory", name: "Chat", marker: true, enabled: true },
          ],
          prompt_order: [
            {
              character_id: 100001,
              order: [
                { identifier: "main", enabled: true },
                { identifier: "anti_rp", enabled: true },
                { identifier: "chatHistory", enabled: true },
              ],
            },
          ],
        },
      })

      // Write a v1 .opentrope/overlays.json fixture
      fs.mkdirSync(path.join(dir, ".opentrope"), { recursive: true })
      fs.writeFileSync(
        path.join(dir, ".opentrope", "overlays.json"),
        JSON.stringify({
          activeOverlayMode: "write",
          selectedGreetingIndex: 0,
          worldbookOverrides: { "wb-1": false },
          overlaysByPreset: {
            fog: {
              presetId: "fog",
              presetName: "FogPreset",
              tavern: { mode: "tavern", promptOverrides: {}, regexOverrides: {} },
              write: { mode: "write", promptOverrides: { anti_rp: false, main: true }, regexOverrides: {} },
            },
          },
        }),
        "utf-8",
      )

      const migrated = await getStorySwitches({ dir })
      expect(migrated.overlay?.plan?.promptOverrides).toEqual({ anti_rp: false, main: true })
      expect(migrated.overlay?.build?.promptOverrides).toEqual({ anti_rp: false, main: true })
      expect(migrated.overlay?.plan?.worldbookOverrides).toEqual({ "wb-1": false })
      expect(migrated.styleSections?.map((s) => s.id)).toEqual(["sec:preamble", "h2:口吻"])

      // Persist global default in isolated OPENTROPE_CONFIG_DIR/overlays.json and verify layering
      const globalSaved = await updateStorySwitchOverlay({
        dir,
        presetId: "fog",
        mode: "plan",
        scope: "global",
        regexOverrides: { global_rule: false },
      })
      expect(globalSaved.hasGlobalDefault).toBe(true)
      expect(fs.existsSync(path.join(configDir, "overlays.json"))).toBe(true)

      const assets = loadWorkspaceRuntimeAssets(dir, {
        mode: "plan",
        presetId: "fog",
        bindingOverlay: { plan: { from_binding: true } },
      })
      expect(assets.overlayOverride?.mode).toBe("plan")
      expect(assets.overlayOverride?.promptOverrides).toMatchObject({
        from_binding: true,
        anti_rp: false,
        main: true,
      })
      expect(assets.overlayOverride?.regexOverrides).toMatchObject({ global_rule: false })

      // 2-level subagent lineage helper
      const level1Meta = inheritOpenTropeSessionMetadata(
        { agent: "write", metadata: {} },
        ["story-long-write"],
      )
      const level2Meta = inheritOpenTropeSessionMetadata(
        { agent: "general", metadata: level1Meta },
        ["story-review"],
      )
      const parsedL2 = readOpenTropeSessionMetadata({ metadata: level2Meta })
      expect(parsedL2).toEqual({
        rootMode: "write",
        rootAgent: "write",
        parentAgent: "general",
        activeSkills: ["story-long-write", "story-review"],
      })

      const buildL1Meta = inheritOpenTropeSessionMetadata({ agent: "build", metadata: {} })
      expect(readOpenTropeSessionMetadata({ metadata: buildL1Meta })?.rootMode).toBe("build")
    } finally {
      if (prevConfigEnv === undefined) delete process.env.OPENTROPE_CONFIG_DIR
      else process.env.OPENTROPE_CONFIG_DIR = prevConfigEnv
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
