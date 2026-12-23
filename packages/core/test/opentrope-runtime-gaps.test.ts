import { afterEach, describe, expect, test } from "bun:test"
import { Message } from "@opencode/ai/effect"
import { BranchManager, StoryStateStore, createDefaultNovelSchema } from "@opentrope/story-state"
import { Effect, Layer, Scope, Stream } from "effect"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  DEFAULT_VERIFY_TIMEOUT_MS,
  isVersionPublished,
  verifyPublishedPackages,
} from "../../../script/opentrope-release.js"
import { Config } from "../src/config.js"
import { Generate } from "../src/generate.js"
import { Location } from "../src/location.js"
import { Model } from "../src/model.js"
import { Provider } from "../src/provider.js"
import {
  OPENTROPE_WRITING_TOOL_NAMES,
  OpenTropeHooks,
  OpenTropeStoryPlugin,
  STORY_AI_PATTERNS_TOOL,
  STORY_CHAPTER_CHECK_TOOL,
  STORY_EXPORT_ANALYSIS_CARDS_TOOL,
  STORY_OUTLINE_VIEW_TOOL,
  createOpenTropeStoryHookHandlers,
  distillStoryFloors,
  forkStoryBranch,
  getOpenTropeServiceLlmHooks,
  getStoryBranches,
  getStoryState,
  importStoryCards,
  importStoryChat,
  initStoryWorkspace,
  mergeOpenTropeConfig,
  openTropeEventHub,
  patchStoryVariables,
  polishStoryFloors,
  registerOpenTropeWritingTools,
  rollbackStoryBranch,
  setOpenTropeServiceLlmHooks,
  swipeStoryFloor,
  switchStoryBranch,
  waitForPendingSettlements,
  type OpenTropeSseEvent,
} from "../src/opentrope.js"
import { AbsolutePath } from "../src/schema.js"
import { Skill } from "../src/skill.js"
import type { Tool } from "../src/tool.js"

const tempDirs: string[] = []
const unregisters: Array<() => void> = []

function messageListText(messages: ReadonlyArray<{ readonly content: unknown }> | undefined): string {
  if (!messages) return ""
  return messages
    .map((m) => {
      if (typeof m.content === "string") return m.content
      if (Array.isArray(m.content)) {
        return m.content
          .map((part) => {
            if (typeof part === "string") return part
            if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") {
              return (part as { text: string }).text
            }
            return ""
          })
          .join("")
      }
      return ""
    })
    .join("\n")
}

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function seedTavernWorkspace(dir: string): void {
  fs.mkdirSync(path.join(dir, "设定", "预设"), { recursive: true })
  fs.mkdirSync(path.join(dir, "设定", "角色"), { recursive: true })
  fs.mkdirSync(path.join(dir, "设定", "世界观"), { recursive: true })
  fs.mkdirSync(path.join(dir, "正文"), { recursive: true })
  fs.mkdirSync(path.join(dir, "大纲"), { recursive: true })

  fs.writeFileSync(
    path.join(dir, "设定", "预设", "酒馆文风.preset.json"),
    JSON.stringify(
      {
        name: "酒馆文风预设",
        temperature: 1.0,
        prompts: [
          {
            identifier: "sys_main",
            name: "Main System",
            role: "system",
            system_prompt: true,
            content: "你正在演绎《霜夜灯录》。摘要={{xbgetvar::demo.summary}}；家训={{xbgetvar::house.motto}}",
            enabled: true,
          },
          {
            identifier: "chatHistory",
            name: "Chat History",
            marker: true,
            enabled: true,
          },
        ],
        prompt_order: [
          {
            character_id: 100001,
            order: [
              { identifier: "sys_main", enabled: true },
              { identifier: "chatHistory", enabled: true },
            ],
          },
        ],
        extensions: {
          regex_scripts: [
            {
              id: "rx_preset_clean",
              scriptName: "Strip Preset Watermark",
              findRegex: "/\\[PRESET_TAG\\]/g",
              replaceString: "",
              placement: [2],
              disabled: false,
            },
          ],
        },
      },
      null,
      2,
    ),
    "utf-8",
  )

  fs.writeFileSync(
    path.join(dir, "设定", "角色", "温南枝.card.json"),
    JSON.stringify(
      {
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: "温南枝",
          description: "云州钟表行掌柜。",
          personality: "沉稳冷静。",
          scenario: "云州霜夜。",
          first_mes: "铜铃轻响，她抬眸看向来客。",
          mes_example: "",
          extensions: {
            regex_scripts: [
              {
                id: "rx_card_clean",
                scriptName: "Strip Card Watermark",
                findRegex: "/\\[CARD_TAG\\]/g",
                replaceString: "",
                placement: [2],
                disabled: false,
              },
            ],
          },
        },
      },
      null,
      2,
    ),
    "utf-8",
  )

  const store = new StoryStateStore({
    projectRoot: dir,
    initialVariables: {
      ...createDefaultNovelSchema({
        position: { volume: 1, chapter: 1, story_time: "冬夜", scene: "云州南市" },
      }),
      custom: {
        summary_override: "来自项目映射表的覆盖摘要",
        motto: "雪夜持灯，寸步不让",
      },
    } as unknown as Record<string, never>,
  })
  store.close()
}

afterEach(async () => {
  await waitForPendingSettlements()
  setOpenTropeServiceLlmHooks({})
  OpenTropeHooks.clear()
  while (unregisters.length > 0) {
    unregisters.pop()!()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("P0-1 + P0-2 + P0-3 + P1-8: Live tavern floor recording, regex cleaning, branch history hydration, settlement & xbgetvar overrides", () => {
  test("records user+assistant floors, applies stacked preset+card regex cleaning, honors Track A/B/inline-only/off settlement, and hydrates branch/swipe/rollback/import-chat history", async () => {
    const dir = makeTempDir("ot-runtime-tavern-")
    seedTavernWorkspace(dir)

    // P1-8: Project-level .opentrope/xbgetvar-map.json overrides built-in semantic mapping
    fs.mkdirSync(path.join(dir, ".opentrope"), { recursive: true })
    fs.writeFileSync(
      path.join(dir, ".opentrope", "xbgetvar-map.json"),
      JSON.stringify({
        mappings: {
          "demo.summary": "custom.summary_override",
          "house.motto": { source: "variable", path: "custom.motto" },
        },
      }),
      "utf-8",
    )

    let activeSettlement: "auto" | "inline-only" | "off" = "auto"
    const otConfig = () => ({
      ...mergeOpenTropeConfig([]),
      settlement: activeSettlement,
      preset_bindings: [
        {
          provider_id: "newapi",
          model_glob: "glm-*",
          preset: "设定/预设/酒馆文风.preset.json",
          enabled: true,
        },
      ],
    })

    unregisters.push(
      OpenTropeHooks.register(
        `test.tavern:${dir}`,
        createOpenTropeStoryHookHandlers({
          getDirectory: () => dir,
          getConfig: otConfig,
        }),
      ),
    )

    let logisticsCalls = 0
    let failLogistics = false
    setOpenTropeServiceLlmHooks({
      resolveSlotModel: (slot) => (slot === "logistics" ? "mock/logistics-fast" : undefined),
      logisticsComplete: async () => {
        logisticsCalls += 1
        if (failLogistics) {
          throw new Error("Simulated transient logistics outage")
        }
        return JSON.stringify({
          patches: [
            { op: "replace", path: "/position/scene", value: "钟表行暗室" },
            { op: "add", path: "/track_b_clue", value: "青铜齿轮钥匙" },
          ],
          summary: {
            title: "钟表行夜谈",
            text: "温南枝引主角进入钟表行暗室，交出青铜齿轮钥匙。",
            keyFacts: ["发现青铜齿轮钥匙"],
          },
        })
      },
    })

    const sseEvents: OpenTropeSseEvent[] = []
    unregisters.push(openTropeEventHub.subscribe((event) => sseEvents.push(event), dir))

    // Turn 1: raw output has <think>, preset/card regex markers, legacy status block, HTML, and <UpdateVariable> (Track A inline)
    const rawTurn1 = [
      "<think>内部推理不应落库</think>",
      "温南枝推过一盏油灯，压低声音道：「今夜水门将启。」[PRESET_TAG][CARD_TAG]",
      "<div class=\"status-bar\">HUD</div>",
      "===【状态面板】===\n场景：南市钟表行\n===",
      "<UpdateVariable>",
      '[{"op":"replace","path":"/position/scene","value":"南市钟表行"},{"op":"add","path":"/lantern_lit","value":true}]',
      "</UpdateVariable>",
    ].join("\n")

    const turn1Res = await OpenTropeHooks.runOnTurnCompleted({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      providerID: "newapi",
      modelID: "glm-5",
      userInput: "我推开钟表行的木门，向温南枝出示铜符。",
      rawAssistantOutput: rawTurn1,
    })

    expect(turn1Res).toBeDefined()
    expect(turn1Res?.handled).toBe(true)
    expect(turn1Res?.cleanedOutput).toContain("温南枝推过一盏油灯")
    expect(turn1Res?.cleanedOutput).not.toContain("<think>")
    expect(turn1Res?.cleanedOutput).not.toContain("[PRESET_TAG]")
    expect(turn1Res?.cleanedOutput).not.toContain("[CARD_TAG]")
    expect(turn1Res?.cleanedOutput).not.toContain("状态面板")
    expect(turn1Res?.cleanedOutput).not.toContain("<UpdateVariable>")
    expect(turn1Res?.cleanedOutput).not.toContain("<div")
    expect(turn1Res?.userFloorNodeId).toBeDefined()
    expect(turn1Res?.assistantFloorNodeId).toBeDefined()
    expect(turn1Res?.settlementTrack).toBe("inline")
    expect(turn1Res?.appliedPatches).toBe(2)
    expect(logisticsCalls).toBe(0)

    // Verify both user & assistant floors persisted, with rawOutput preserved on assistant floor
    const branchesAfterT1 = await getStoryBranches({ dir })
    expect(branchesAfterT1.floors).toHaveLength(2)
    expect(branchesAfterT1.floors[0]?.role).toBe("user")
    expect(branchesAfterT1.floors[0]?.swipes[0]).toContain("向温南枝出示铜符")
    expect(branchesAfterT1.floors[1]?.role).toBe("assistant")
    expect(branchesAfterT1.floors[1]?.swipes[0]).toBe(turn1Res?.cleanedOutput ?? "")

    const verifyRawStore = new StoryStateStore({ projectRoot: dir })
    try {
      const assistantNode = verifyRawStore.getSnapshot(branchesAfterT1.floors[1]!.nodeId)
      expect(assistantNode?.swipes[0]?.rawOutput).toContain("[PRESET_TAG]")
      expect(assistantNode?.swipes[0]?.rawOutput).toContain("<UpdateVariable>")
    } finally {
      verifyRawStore.close()
    }

    // Track A state & SSE verified
    const stateAfterT1 = await getStoryState({ dir })
    expect(stateAfterT1.settlement).toBe("auto")
    expect((stateAfterT1.variables.position as Record<string, unknown>).scene).toBe("南市钟表行")
    expect(stateAfterT1.variables.lantern_lit).toBe(true)
    expect(sseEvents.some((e) => e.type === "opentrope.branch.updated")).toBe(true)
    expect(sseEvents.some((e) => e.type === "opentrope.state.updated")).toBe(true)

    // Prompt hydration before Turn 2: MUST hydrate Turn 1 floors from active branch AND expand P1-8 xbgetvar overrides!
    const promptBeforeT2 = await OpenTropeHooks.runTransformScopedPrompt({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      activeSkills: [],
      providerID: "newapi",
      modelID: "glm-5",
      system: [],
      // Intentionally pass STALE/different prior history alongside the new user turn to prove active branch floors replace prior history!
      messages: [
        Message.make({ role: "user", content: "STALE_SESSION_MESSAGE_SHOULD_NOT_BE_USED" }),
        Message.make({ role: "assistant", content: "STALE_ASSISTANT_SHOULD_NOT_BE_USED" }),
        Message.make({ role: "user", content: "我追问暗道机关的下落。" }),
      ],
    })
    expect(promptBeforeT2?.applyPreset).toBe(true)
    const joinedPromptT2 = [...(promptBeforeT2?.system ?? []), messageListText(promptBeforeT2?.messages)].join("\n")
    expect(joinedPromptT2).toContain("来自项目映射表的覆盖摘要")
    expect(joinedPromptT2).toContain("雪夜持灯，寸步不让")
    expect(joinedPromptT2).toContain("温南枝推过一盏油灯")
    expect(joinedPromptT2).not.toContain("STALE_SESSION_MESSAGE_SHOULD_NOT_BE_USED")

    // Turn 2: no inline tags -> triggers Track B background logistics settlement
    const turn2Res = await OpenTropeHooks.runOnTurnCompleted({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      providerID: "newapi",
      modelID: "glm-5",
      userInput: "我追问暗道机关的下落。",
      rawAssistantOutput: "她轻拨柜台后的挂钟指针，暗门缓缓滑开。[PRESET_TAG]",
    })
    expect(turn2Res?.settlementTrack).toBe("logistics")
    await waitForPendingSettlements()
    expect(logisticsCalls).toBe(1)

    const stateAfterT2 = await getStoryState({ dir })
    expect((stateAfterT2.variables.position as Record<string, unknown>).scene).toBe("钟表行暗室")
    expect(stateAfterT2.variables.track_b_clue).toBe("青铜齿轮钥匙")
    expect(fs.readFileSync(path.join(dir, "追踪", "summaries.md"), "utf-8")).toContain("青铜齿轮钥匙")
    expect(fs.readFileSync(path.join(dir, "追踪", "variables.current.json"), "utf-8")).toContain("青铜齿轮钥匙")

    // Swipe switch on Turn 1 assistant floor -> prompt hydration IMMEDIATELY reflects new active swipe!
    const t1AssistantNodeId = branchesAfterT1.floors[1]!.nodeId
    const swipeSeedStore = new StoryStateStore({ projectRoot: dir })
    try {
      new BranchManager(swipeSeedStore).addSwipe(t1AssistantNodeId, {
        content: "【二号备选台词】温南枝反手锁上店门，低声警告东城已有眼线。",
        activate: false,
      })
    } finally {
      swipeSeedStore.close()
    }
    await swipeStoryFloor({
      dir,
      nodeId: t1AssistantNodeId,
      swipeIndex: 1,
    })
    const promptAfterSwipe = await OpenTropeHooks.runTransformScopedPrompt({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      activeSkills: [],
      providerID: "newapi",
      modelID: "glm-5",
      system: [],
      messages: [Message.make({ role: "user", content: "继续探查。" })],
    })
    const swipePromptText = messageListText(promptAfterSwipe?.messages)
    expect(swipePromptText).toContain("二号备选台词")
    expect(swipePromptText).not.toContain("温南枝推过一盏油灯")

    // Branch fork + switch + rollback -> prompt hydration IMMEDIATELY follows active branch & rolled-back head!
    const altBranch = await forkStoryBranch({
      dir,
      branchName: "alt-route",
      fromSnapshotId: t1AssistantNodeId,
    })
    expect(altBranch.activeBranchId).toBe(altBranch.branch.id)

    const promptOnAlt = await OpenTropeHooks.runTransformScopedPrompt({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      activeSkills: [],
      providerID: "newapi",
      modelID: "glm-5",
      system: [],
      messages: [Message.make({ role: "user", content: "走屋顶离开。" })],
    })
    const altPromptText = messageListText(promptOnAlt?.messages)
    expect(altPromptText).toContain("二号备选台词")
    expect(altPromptText).not.toContain("暗门缓缓滑开")

    // Switch back to main and rollback to Turn 1 assistant -> Turn 2 disappears from prompt history!
    await switchStoryBranch({ dir, branchId: "main" })
    await rollbackStoryBranch({ dir, branchId: "main", targetSnapshotId: t1AssistantNodeId })
    const promptAfterRollback = await OpenTropeHooks.runTransformScopedPrompt({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      activeSkills: [],
      providerID: "newapi",
      modelID: "glm-5",
      system: [],
      messages: [Message.make({ role: "user", content: "重新决定下一步。" })],
    })
    const rollbackPromptText = messageListText(promptAfterRollback?.messages)
    expect(rollbackPromptText).not.toContain("暗门缓缓滑开")

    // Graceful failure: if logistics throws, live turn STILL succeeds cleanly!
    failLogistics = true
    const resilientTurn = await OpenTropeHooks.runOnTurnCompleted({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      providerID: "newapi",
      modelID: "glm-5",
      userInput: "推窗望向巷尾。",
      rawAssistantOutput: "寒风卷雪掠过屋檐，远巷灯火忽明忽暗。",
    })
    await waitForPendingSettlements()
    expect(resilientTurn?.handled).toBe(true)
    expect(resilientTurn?.assistantFloorNodeId).toBeDefined()
    expect(logisticsCalls).toBe(2)

    // inline-only mode skips Track B when no inline tags exist
    failLogistics = false
    activeSettlement = "inline-only"
    const callsBeforeInlineOnly = logisticsCalls
    const inlineOnlyRes = await OpenTropeHooks.runOnTurnCompleted({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      providerID: "newapi",
      modelID: "glm-5",
      userInput: "听檐下风声。",
      rawAssistantOutput: "巷口传来更夫梆子声。",
    })
    await waitForPendingSettlements()
    expect(inlineOnlyRes?.settlementTrack).toBe("noop")
    expect(logisticsCalls).toBe(callsBeforeInlineOnly)

    // off mode skips even inline <UpdateVariable>
    activeSettlement = "off"
    const offRes = await OpenTropeHooks.runOnTurnCompleted({
      directory: dir,
      sessionID: "ses_tavern_1",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      providerID: "newapi",
      modelID: "glm-5",
      userInput: "翻开账本。",
      rawAssistantOutput:
        '账本页脚留着朱批。<UpdateVariable>[{"op":"add","path":"/off_mode_leak","value":true}]</UpdateVariable>',
    })
    await waitForPendingSettlements()
    expect(offRes?.settlementTrack).toBe("off")
    const stateAfterOff = await getStoryState({ dir })
    expect(stateAfterOff.variables.off_mode_leak).toBeUndefined()
  })

  test("continues an imported SillyTavern chat directly in live tavern mode via hydrated floor history", async () => {
    const dir = makeTempDir("ot-runtime-import-continue-")
    await initStoryWorkspace({
      dir,
      title: "导入续写测试",
      genre: "悬疑",
      mode: "long",
      protagonistName: "沈青",
    })

    const chatJsonl = [
      JSON.stringify({ name: "沈青", is_user: true, mes: "今夜渡口雾气极重，船夫还没露面。" }),
      JSON.stringify({ name: "林晚", is_user: false, mes: "渡口灯笼已熄了两盏，恐怕有人提前截船。" }),
    ].join("\n")

    const imported = await importStoryChat({
      dir,
      chatContent: chatJsonl,
      sourceFormat: "jsonl",
      proseMode: "clean_split",
    })
    expect(imported.restoredFloorCount).toBe(2)

    unregisters.push(
      OpenTropeHooks.register(
        `test.import.continue:${dir}`,
        createOpenTropeStoryHookHandlers({
          getDirectory: () => dir,
          getConfig: () => mergeOpenTropeConfig([]),
        }),
      ),
    )

    const assembled = await OpenTropeHooks.runTransformScopedPrompt({
      directory: dir,
      sessionID: "ses_continue_import",
      agentID: "tavern",
      mode: "tavern",
      rootMode: "tavern",
      activeSkills: [],
      providerID: "newapi",
      modelID: "glm-5",
      system: [],
      messages: [Message.make({ role: "user", content: "我顺着栈桥向岸边摸去。" })],
    })
    const messagesText = messageListText(assembled?.messages)
    expect(messagesText).toContain("今夜渡口雾气极重")
    expect(messagesText).toContain("渡口灯笼已熄了两盏")
  })
})

describe("P0-3: OpenTropeStoryPlugin startup wiring for setOpenTropeServiceLlmHooks & writing tools", () => {
  test("wires service LLM hooks on activation, registers all 4 native writing tools, and cleans up on scope close", async () => {
    const dir = makeTempDir("ot-plugin-wire-")
    const addedTools: string[] = []
    const scope = Effect.runSync(Scope.make())

    const configDoc = {
      opentrope: {
        models: {
          main: { providerID: "mock-main", model: "main-writer" },
          planner: { providerID: "mock-plan", model: "plan-architect" },
          logistics: { providerID: "mock-log", model: "log-fast" },
        },
      },
    }

    const configLayer = Layer.succeed(Config.Service, {
      get: () => Effect.succeed(configDoc),
      entries: () => Effect.succeed([{ type: "document", info: configDoc }]),
    } as unknown as Config.Interface)

    const generateLayer = Layer.succeed(Generate.Service, {
      stream: () => Stream.empty,
      text: () => Effect.succeed("mock-generated-text"),
    } as unknown as Generate.Interface)

    const providerLayer = Layer.succeed(Provider.Service, {
      get: () => Effect.succeed(undefined),
      list: () => Effect.succeed([]),
    } as unknown as Provider.Interface)

    const modelLayer = Layer.succeed(Model.Service, {
      get: () => Effect.succeed(undefined),
      list: () => Effect.succeed([]),
    } as unknown as Model.Interface)

    const locationLayer = Layer.succeed(Location.Service, {
      directory: AbsolutePath.make(dir),
      worktree: AbsolutePath.make(dir),
    } as unknown as Location.Interface)

    const skillLayer = Layer.succeed(Skill.Service, {
      all: () => Effect.succeed([]),
      dirs: () => Effect.succeed([]),
      get: () => Effect.succeed(undefined),
      transform: () => Effect.void,
    } as unknown as Skill.Interface)

    const mockHost = {
      agent: { transform: () => Effect.void },
      tool: {
        transform: (fn: (editor: Tool.Editor) => void) =>
          Effect.sync(() => {
            const editor = {
              list: () => [],
              get: () => undefined,
              add: (def: { name: string }) => {
                addedTools.push(def.name)
              },
              update: () => {},
              remove: () => {},
            } as unknown as Tool.Editor
            fn(editor)
          }),
      },
      config: { transform: () => Effect.void },
      skill: { transform: () => Effect.void },
      event: { subscribe: () => Stream.empty },
    }

    await Effect.runPromise(
      OpenTropeStoryPlugin.effect(mockHost as never).pipe(
        Effect.provide(Layer.mergeAll(configLayer, locationLayer, skillLayer, generateLayer, providerLayer, modelLayer)),
        Scope.provide(scope),
      ),
    )

    expect(addedTools.sort()).toEqual([...OPENTROPE_WRITING_TOOL_NAMES].sort())
    const hooks = getOpenTropeServiceLlmHooks()
    expect(hooks.resolveSlotModel?.("main")).toBe("mock-main/main-writer")
    expect(hooks.resolveSlotModel?.("planner")).toBe("mock-plan/plan-architect")
    expect(hooks.resolveSlotModel?.("logistics")).toBe("mock-log/log-fast")

    await Effect.runPromise(Scope.close(scope, Effect.void as never))
    const hooksAfterClose = getOpenTropeServiceLlmHooks()
    expect(hooksAfterClose.resolveSlotModel).toBeUndefined()
  })
})

describe("P1-5: LLM-backed distill (planner), polish (main), and import-chat literary_recast (main) with deterministic fallback", () => {
  test("uses configured planner/main LLM hooks and cleanly falls back to deterministic local rules when disabled or unconfigured", async () => {
    const dir = makeTempDir("ot-llm-ops-")
    await initStoryWorkspace({
      dir,
      title: "精修提炼测试",
      genre: "悬疑",
      mode: "long",
      protagonistName: "陆知秋",
    })

    const store = new StoryStateStore({ projectRoot: dir })
    try {
      const branches = new BranchManager(store)
      branches.appendFloor("main", { role: "user", content: "我在雨夜推开当铺后门，质问掌柜玉佩的下落。" })
      branches.appendFloor("main", {
        role: "assistant",
        content: "掌柜面色骤变，从账簿夹层抽出一纸当票，低声道玉佩已被送往北城码头。",
      })
    } finally {
      store.close()
    }

    // 1. With LLM hooks configured
    setOpenTropeServiceLlmHooks({
      resolveSlotModel: (slot) =>
        slot === "planner" ? "mock-plan/reasoner-v1" : slot === "main" ? "mock-main/prose-v1" : undefined,
      distillWithLlm: async () => "## 第1章 当票寻踪\n\n- 场景：雨夜当铺\n- 冲突：陆知秋逼问玉佩去向\n- 钩子：玉佩流向北城码头",
      polishWithLlm: async () => "## 第1章 当票寻踪\n\n雨丝斜打在青瓦上，陆知秋推开后门，指尖扣在褪色的柜台边沿。",
      recastWithLlm: async () => "秋雨漫过青石阶，沈青在渡口灯影下认出了那枚旧玉佩。",
    })

    const distilledLlm = await distillStoryFloors({
      dir,
      branchId: "main",
      fromFloor: 1,
      toFloor: 2,
      chapterNumber: 1,
    })
    expect(distilledLlm.usedLlm).toBe(true)
    expect(distilledLlm.resolvedModel).toBe("mock-plan/reasoner-v1")
    expect(distilledLlm.outlineMarkdown).toContain("雨夜当铺")

    const polishedLlm = await polishStoryFloors({
      dir,
      branchId: "main",
      fromFloor: 1,
      toFloor: 2,
      chapterNumber: 1,
      chapterTitle: "当票寻踪",
    })
    expect(polishedLlm.usedLlm).toBe(true)
    expect(polishedLlm.resolvedModel).toBe("mock-main/prose-v1")
    expect(polishedLlm.chapterMarkdown).toContain("雨丝斜打在青瓦上")

    const importDirLlm = makeTempDir("ot-recast-llm-")
    const chatData = [
      JSON.stringify({ name: "沈青", is_user: true, mes: "我走上渡口寻找玉佩。" }),
      JSON.stringify({ name: "林晚", is_user: false, mes: "你在灯笼下看见了旧玉佩的碎纹。" }),
    ].join("\n")

    const importLlm = await importStoryChat({
      dir: importDirLlm,
      chatContent: chatData,
      sourceFormat: "jsonl",
      proseMode: "literary_recast",
    })
    expect(importLlm.usedLlm).toBe(true)
    expect(importLlm.resolvedModel).toBe("mock-main/prose-v1")
    expect(fs.readFileSync(importLlm.chapters[0]!.filePath, "utf-8")).toContain("秋雨漫过青石阶")

    // 2. Explicit deterministic opt-out (`useLlm: false` / `deterministic: true`)
    const distilledDet = await distillStoryFloors({
      dir,
      branchId: "main",
      fromFloor: 1,
      toFloor: 2,
      chapterNumber: 2,
      useLlm: false,
    })
    expect(distilledDet.usedLlm).toBe(false)
    expect(distilledDet.resolvedModel).toBeUndefined()

    const polishedDet = await polishStoryFloors({
      dir,
      branchId: "main",
      fromFloor: 1,
      toFloor: 2,
      chapterNumber: 2,
      useLlm: false,
    })
    expect(polishedDet.usedLlm).toBe(false)
    expect(polishedDet.resolvedModel).toBeUndefined()

    const importDirDet = makeTempDir("ot-recast-det-")
    const importDet = await importStoryChat({
      dir: importDirDet,
      chatContent: chatData,
      sourceFormat: "jsonl",
      proseMode: "literary_recast",
      deterministic: true,
    })
    expect(importDet.usedLlm).toBe(false)
    expect(importDet.resolvedModel).toBeUndefined()

    // 3. Unconfigured slots fallback cleanly without throwing
    setOpenTropeServiceLlmHooks({})
    const distilledFallback = await distillStoryFloors({
      dir,
      branchId: "main",
      fromFloor: 1,
      toFloor: 2,
      chapterNumber: 3,
    })
    expect(distilledFallback.usedLlm).toBe(false)
    const polishedFallback = await polishStoryFloors({
      dir,
      branchId: "main",
      fromFloor: 1,
      toFloor: 2,
      chapterNumber: 3,
    })
    expect(polishedFallback.usedLlm).toBe(false)
    const importDirFallback = makeTempDir("ot-recast-fallback-")
    const importFallback = await importStoryChat({
      dir: importDirFallback,
      chatContent: chatData,
      sourceFormat: "jsonl",
      proseMode: "literary_recast",
    })
    expect(importFallback.usedLlm).toBe(false)
  })
})

describe("P1-6 + P1-7: Native writing tools & book analysis card exporter", () => {
  test("executes story_chapter_check, story_ai_patterns, story_outline_view, and story_export_analysis_cards", async () => {
    const dir = makeTempDir("ot-writing-tools-")
    fs.mkdirSync(path.join(dir, "正文"), { recursive: true })
    fs.mkdirSync(path.join(dir, "大纲"), { recursive: true })

    const chapterPath = path.join(dir, "正文", "第001章_夜雾初起.md")
    fs.writeFileSync(
      chapterPath,
      [
        "## 第1章 夜雾初起",
        "",
        "深秋的雨丝斜落青石板，陆知秋站在钟表行檐下，指节轻叩湿冷的门环——那不是犹豫，而是蓄势待发的锋芒。",
        "真正的风暴，才刚刚开始。",
      ].join("\n"),
      "utf-8",
    )

    const outlinePath = path.join(dir, "大纲", "卷纲_第1卷.md")
    fs.writeFileSync(
      outlinePath,
      [
        "# 第1卷 霜夜旧案",
        "",
        "## 单元 L1-1 钟表行迷雾",
        "> 作用域：单元级 L1-1",
        "- 章节范围：第1-2章",
        "- 场景：云州南市钟表行",
        "- 冲突：铜符真伪之争",
        "- 钩子：挂钟暗格开启",
        "",
        "## 单元 L1-2 暗道青灯",
        "> 作用域：单元级 L1-2",
        "- 章节范围：第3-4章",
        "- 场景：地下水道",
        "- 冲突：遭遇埋伏",
        "- 钩子：断剑铭文现世",
      ].join("\n"),
      "utf-8",
    )

    type RegisteredTool = {
      readonly name: string
      readonly execute: (input: unknown, ctx: unknown) => Effect.Effect<{ output: unknown; content: string }, unknown>
    }
    const registry = new Map<string, RegisteredTool>()
    const editor = {
      list: () => Array.from(registry.values()),
      get: (name: string) => registry.get(name),
      add: (def: RegisteredTool) => {
        registry.set(def.name, def)
      },
      update: () => {},
      remove: (name: string) => {
        registry.delete(name)
      },
    } as unknown as Tool.Editor

    registerOpenTropeWritingTools(editor, { getDirectory: () => dir })
    expect(Array.from(registry.keys()).sort()).toEqual([...OPENTROPE_WRITING_TOOL_NAMES].sort())

    const toolCtx = {
      sessionID: "ses_tools",
      messageID: "msg_tools",
      callID: "call_tools",
      agent: "narrative-writer",
    }

    // 1. story_chapter_check
    const checkTool = registry.get(STORY_CHAPTER_CHECK_TOOL)!
    const checkRes = await Effect.runPromise(
      checkTool.execute({ filePath: "正文/第001章_夜雾初起.md", platform: "起点", expectedChapterNumber: 1 }, toolCtx),
    )
    expect(checkRes.content.length).toBeGreaterThan(20)
    expect((checkRes.output as { wordcount: { actual: number } }).wordcount.actual).toBeGreaterThan(30)

    // Path traversal must fail cleanly
    await expect(
      Effect.runPromise(checkTool.execute({ filePath: "../../etc/passwd" }, toolCtx)),
    ).rejects.toThrow(/escapes workspace/)

    // 2. story_ai_patterns
    const aiTool = registry.get(STORY_AI_PATTERNS_TOOL)!
    const aiRes = await Effect.runPromise(aiTool.execute({ filePath: "正文/第001章_夜雾初起.md", mode: "long" }, toolCtx))
    expect(aiRes.content).toContain("AI Patterns Report")
    expect((aiRes.output as { counts: { total: number } }).counts.total).toBeGreaterThan(0)

    // 3. story_outline_view
    const outlineTool = registry.get(STORY_OUTLINE_VIEW_TOOL)!
    const tocRes = await Effect.runPromise(
      outlineTool.execute({ filePath: "大纲/卷纲_第1卷.md", mode: "toc" }, toolCtx),
    )
    expect(tocRes.content).toContain("钟表行迷雾")
    expect(tocRes.content).toContain("暗道青灯")
    const chRes = await Effect.runPromise(
      outlineTool.execute({ filePath: "大纲/卷纲_第1卷.md", mode: "chapter", chapter: 1 }, toolCtx),
    )
    expect(chRes.content).toContain("钟表行")

    // 4. story_export_analysis_cards (P1-7)
    const exportTool = registry.get(STORY_EXPORT_ANALYSIS_CARDS_TOOL)!
    const exportRes = await Effect.runPromise(
      exportTool.execute(
        {
          bookTitle: "霜灯秘录",
          genre: "悬疑权谋",
          platform: "起点",
          corePremise: "一枚失踪的青铜齿轮牵出十年前水门旧案。",
          worldOverview: "晚秋云州城分南北二市，地下暗河贯通盐仓与钟楼。",
          characters: [
            {
              name: "温南枝",
              aliases: ["温掌柜"],
              roleSlot: "核心智囊型搭档",
              isProtagonist: false,
              description: "温南枝坐镇云州钟表行，精通机括与暗账。",
              personality: "冷静克制，外冷内热。",
              motivationChain: ["查清父亲失踪真相", "护住钟表行旧契"],
              speechStyle: "言简意赅，喜以钟表走时设喻。",
              conflictHooks: ["手握半张水门机关图"],
            },
          ],
          worldEntries: [
            {
              title: "水门暗河铁律",
              category: "rule",
              keys: ["水门", "暗河"],
              content: "每逢朔望潮汐，云州水门铁闸仅开半炷香。",
              constant: true,
              insertionOrder: 10,
            },
          ],
          styleProfile: {
            pov: "third",
            pacingNotes: "三章一小反转，每章末尾留硬钩子。",
            signatureDirectives: ["白描克制", "善用冷色调感官意象"],
            recommendedTemperature: 0.9,
          },
          properNounsToAnonymize: ["云州", "水门"],
        },
        toolCtx,
      ),
    )

    const summary = exportRes.output as {
      valid: boolean
      tavernDir: string
      manifestPath: string
      characterCardCount: number
      lorebookEntryCount: number
      writtenFiles: string[]
      validationWarnings: string[]
    }
    expect(summary.valid).toBe(true)
    expect(summary.validationWarnings).toEqual([])
    expect(summary.tavernDir).toBe("拆文库/霜灯秘录/tavern")
    expect(summary.characterCardCount).toBe(1)
    expect(summary.lorebookEntryCount).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(path.join(dir, summary.manifestPath))).toBe(true)
    for (const rel of summary.writtenFiles) {
      expect(fs.existsSync(path.join(dir, rel))).toBe(true)
    }
  })
})

describe("P2-9 + P2-10: Variable patch/undo service, release registry verification & QuickJS WASM card check", () => {
  test("patchStoryVariables commits checkpoint snapshots without polluting floors and supports undo", async () => {
    const dir = makeTempDir("ot-var-patch-")
    await initStoryWorkspace({
      dir,
      title: "变量检查点",
      genre: "奇幻",
      mode: "long",
      protagonistName: "季安",
    })

    const res = await patchStoryVariables({
      dir,
      summaryNote: "手工修正好感度",
      patch: [
        { op: "add", path: "/affinity", value: 85 },
        { op: "replace", path: "/position/scene", value: "藏书阁" },
      ],
    })
    expect(res.ok).toBe(true)
    expect(res.variables.affinity).toBe(85)
    expect((res.variables.position as Record<string, unknown>).scene).toBe("藏书阁")

    const branches = await getStoryBranches({ dir })
    expect(branches.floors).toHaveLength(0)

    const undone = await patchStoryVariables({ dir, undo: true })
    expect(undone.ok).toBe(true)
    expect(undone.undone).toBe(true)
    expect(undone.variables.affinity).toBeUndefined()
  })

  test("verifyPublishedPackages polls concurrently with cache-busted direct/dist-tags/packument checks over a 10-minute window", async () => {
    expect(DEFAULT_VERIFY_TIMEOUT_MS).toBe(600_000)

    const seenQueries = new Map<string, string[]>()
    const pathCounts = new Map<string, number>()
    const activeOrder: string[] = []
    const sleeps: number[] = []
    let virtualNow = 1_700_000_000_000

    const mockFetch: typeof globalThis.fetch = (async (input) => {
      const parsed = new URL(String(input))
      const cacheBuster = parsed.searchParams.get("_")
      expect(cacheBuster).toBeTruthy()

      const key = parsed.pathname
      const prevQueries = seenQueries.get(key) ?? []
      prevQueries.push(cacheBuster!)
      seenQueries.set(key, prevQueries)

      const count = (pathCounts.get(key) ?? 0) + 1
      pathCounts.set(key, count)
      activeOrder.push(`${key}#${count}`)

      // 1. Unscoped package returns 404 twice (CDN lag), then 200 on attempt 3
      if (key === "/opentrope/0.1.0-alpha.4") {
        if (count < 3) return new Response("Not Found", { status: 404 })
        return Response.json({ name: "opentrope", version: "0.1.0-alpha.4" })
      }

      // 2. Scoped package returns 404 on direct endpoint, stale dist-tags on attempt 1, then matches dist-tags on attempt 2
      if (key === "/-/package/@opentrope/story-core/dist-tags") {
        if (count < 2) return Response.json({ latest: "0.1.0-alpha.3" })
        return Response.json({ latest: "0.1.0-alpha.4" })
      }

      // 3. Scoped package on proxy returning only packument after >300s simulated lag (inside 360s window)
      if (key === "/%40opentrope%2Fcli-linux-x64") {
        if (virtualNow - 1_700_000_000_000 < 310_000) {
          return Response.json({ versions: { "0.1.0-alpha.3": {} } })
        }
        return Response.json({ versions: { "0.1.0-alpha.4": {} } })
      }

      return new Response("Not Found", { status: 404 })
    }) as typeof globalThis.fetch

    const okResult = await verifyPublishedPackages(
      [
        { name: "opentrope", version: "0.1.0-alpha.4" },
        { name: "@opentrope/story-core", version: "0.1.0-alpha.4" },
        { name: "@opentrope/cli-linux-x64", version: "0.1.0-alpha.4" },
      ],
      {
        baseDelayMs: 2_000,
        maxDelayMs: 15_000,
        fetchImpl: mockFetch,
        now: () => virtualNow,
        sleep: async (ms) => {
          sleeps.push(ms)
          virtualNow += ms
        },
      },
    )

    expect(okResult.verified).toEqual([
      "opentrope@0.1.0-alpha.4",
      "@opentrope/story-core@0.1.0-alpha.4",
      "@opentrope/cli-linux-x64@0.1.0-alpha.4",
    ])
    // Concurrent polling: all 3 packages issue their first direct check before any package reaches attempt #2
    const firstAttemptIdx = [
      activeOrder.indexOf("/opentrope/0.1.0-alpha.4#1"),
      activeOrder.indexOf("/@opentrope/story-core/0.1.0-alpha.4#1"),
      activeOrder.indexOf("/@opentrope/cli-linux-x64/0.1.0-alpha.4#1"),
    ]
    const firstRetryIdx = activeOrder.findIndex((entry) => entry.endsWith("#2"))
    expect(Math.max(...firstAttemptIdx)).toBeLessThan(firstRetryIdx)
    // Every retry uses a distinct cache-busting query value
    const opentropeQueries = seenQueries.get("/opentrope/0.1.0-alpha.4") ?? []
    expect(new Set(opentropeQueries).size).toBe(opentropeQueries.length)
    expect(sleeps.length).toBeGreaterThan(0)

    // Version that never appears fails once the shared wait window expires
    let failNow = 1_700_000_000_000
    await expect(
      verifyPublishedPackages([{ name: "@opentrope/cli-windows-x64", version: "0.1.0-alpha.4" }], {
        timeoutMs: 10_000,
        baseDelayMs: 2_000,
        maxDelayMs: 4_000,
        fetchImpl: mockFetch,
        now: () => failNow,
        sleep: async (ms) => {
          failNow += ms
        },
      }),
    ).rejects.toThrow(/@opentrope\/cli-windows-x64@0\.1\.0-alpha\.4/)
  })

  test("isVersionPublished uses cache-busted direct/dist-tags requests without querying bare packuments", async () => {
    const requestedUrls: string[] = []
    const mockFetch: typeof globalThis.fetch = (async (input) => {
      const url = String(input)
      requestedUrls.push(url)
      const parsed = new URL(url)
      expect(parsed.searchParams.get("_")).toBeTruthy()
      expect(parsed.pathname).not.toBe("/%40opentrope%2Fstory-core")
      expect(parsed.pathname).not.toBe("/opentrope")

      if (parsed.pathname === "/opentrope/0.1.0-alpha.3") {
        return Response.json({ name: "opentrope", version: "0.1.0-alpha.3" })
      }
      if (parsed.pathname === "/-/package/@opentrope/story-core/dist-tags") {
        return Response.json({ latest: "0.1.0-alpha.3" })
      }
      return new Response("Not Found", { status: 404 })
    }) as typeof globalThis.fetch

    expect(await isVersionPublished("opentrope", "0.1.0-alpha.3", { fetchImpl: mockFetch })).toBe(true)
    expect(await isVersionPublished("@opentrope/story-core", "0.1.0-alpha.3", { fetchImpl: mockFetch })).toBe(true)
    expect(await isVersionPublished("@opentrope/story-core", "0.1.0-alpha.4", { fetchImpl: mockFetch })).toBe(false)
    expect(requestedUrls.length).toBeGreaterThanOrEqual(4)
  })

  test("importStoryCards verifies lorebook EJS entries inside the offline QuickJS WASM sandbox", async () => {
    const dir = makeTempDir("ot-quickjs-card-")
    const fixtureDir = makeTempDir("ot-quickjs-fixtures-")
    await initStoryWorkspace({ dir, title: "沙箱自检", genre: "科幻", mode: "long" })

    const okCardPath = path.join(fixtureDir, "ejs-ok.card.json")
    fs.writeFileSync(
      okCardPath,
      JSON.stringify({
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: "EjsOk",
          description: "Test",
          personality: "Calm",
          scenario: "Lab",
          first_mes: "Ready.",
          mes_example: "",
          character_book: {
            entries: [
              {
                id: 1,
                keys: ["probe"],
                content: "Result=<%= 1 + 2 %>",
                enabled: true,
                insertion_order: 10,
              },
            ],
          },
        },
      }),
      "utf-8",
    )

    const okImport = await importStoryCards({ dir, files: [okCardPath] })
    expect(okImport.ok).toBe(true)
    expect(okImport.cards[0]?.securityWarnings ?? []).toEqual([])

    const probeCardPath = path.join(fixtureDir, "ejs-probe.card.json")
    fs.writeFileSync(
      probeCardPath,
      JSON.stringify({
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: "EjsProbe",
          description: "Test",
          personality: "Calm",
          scenario: "Lab",
          first_mes: "Ready.",
          mes_example: "",
          character_book: {
            entries: [
              {
                id: 2,
                keys: ["probe"],
                content: "<% if ((1 + 2) !== 3) throw new Error('math_broken'); throw new Error('QUICKJS_WASM_ALIVE_' + (1 + 2)); %>",
                enabled: true,
                insertion_order: 10,
              },
            ],
          },
        },
      }),
      "utf-8",
    )

    const probeImport = await importStoryCards({ dir, files: [probeCardPath] })
    expect(probeImport.ok).toBe(true)
    expect(probeImport.cards[0]?.securityWarnings.some((w) => w.includes("QUICKJS_WASM_ALIVE_3"))).toBe(true)
  })
})
