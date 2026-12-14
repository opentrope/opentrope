import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { StoryStateStore, createDefaultNovelSchema } from "@opentrope/story-state"
import { Agent } from "../src/agent.js"
import { Model } from "../src/model.js"
import {
  OpenTropeHooks,
  createOpenTropeStoryHookHandlers,
  enrichSubagentCompletionReport,
  forkStoryBranch,
  getStoryBranches,
  getStoryState,
  mergeOpenTropeConfig,
  openTropeEventHub,
  setOpenTropeServiceLlmHooks,
  waitForPendingSettlements,
  type OpenTropeSseEvent,
} from "../src/opentrope.js"
import { Provider } from "../src/provider.js"
import { AbsolutePath } from "../src/schema.js"
import type { Job } from "../src/job.js"
import { SubagentCompletion } from "../src/session/subagent-completion.js"
import { SessionMessage } from "../src/session/message.js"
import { SessionSchema } from "../src/session/schema.js"

const tempDirs: string[] = []
const unregisters: Array<() => void> = []

function makeStoryWorkspace(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  fs.mkdirSync(path.join(dir, "设定", "预设"), { recursive: true })
  fs.mkdirSync(path.join(dir, "设定", "角色"), { recursive: true })
  fs.mkdirSync(path.join(dir, "正文"), { recursive: true })

  fs.writeFileSync(
    path.join(dir, "设定", "预设", "文风.preset.json"),
    JSON.stringify({
      name: "文风预设",
      prompts: [{ identifier: "core", name: "Core", role: "system", content: "白描克制", enabled: true }],
      extensions: {
        regex_scripts: [
          {
            id: "rx_preset",
            scriptName: "Strip Preset Marker",
            findRegex: "/\\[PRESET_NOISE\\]/g",
            replaceString: "",
            placement: [2],
            disabled: false,
          },
        ],
      },
    }),
    "utf-8",
  )

  fs.writeFileSync(
    path.join(dir, "设定", "角色", "主角.card.json"),
    JSON.stringify({
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: {
        name: "陆知秋",
        description: "守更人",
        personality: "冷静",
        scenario: "云州",
        first_mes: "雪落山门。",
        mes_example: "",
        extensions: {
          regex_scripts: [
            {
              id: "rx_card",
              scriptName: "Strip Card Marker",
              findRegex: "/\\[CARD_NOISE\\]/g",
              replaceString: "",
              placement: [2],
              disabled: false,
            },
          ],
        },
      },
    }),
    "utf-8",
  )

  return dir
}

afterEach(async () => {
  await waitForPendingSettlements()
  setOpenTropeServiceLlmHooks({})
  while (unregisters.length > 0) {
    unregisters.pop()!()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function buildSubagentReport(output: string, agentName = "Narrative Writer"): Job.SubagentOutboxReport {
  return {
    notificationID: SessionMessage.ID.create(),
    recovery: {
      kind: "subagent",
      parentSessionID: SessionSchema.ID.create(),
      childSessionID: SessionSchema.ID.create(),
      agent: agentName,
      description: "Draft chapter 3",
    },
    status: "completed",
    output,
  }
}

describe("OpenTrope narrative-writer subagent completion auto-save", () => {
  test("cleans, saves, backs up on overwrite, and appends summary footer into <background-result>", async () => {
    const dir = makeStoryWorkspace("opentrope-core-autosave-")
    const otConfig = {
      ...mergeOpenTropeConfig([]),
      preset_bindings: [
        {
          provider_id: "newapi",
          model_glob: "glm-*",
          preset: "设定/预设/文风.preset.json",
          enabled: true,
        },
      ],
    }

    unregisters.push(
      OpenTropeHooks.register(
        `test.story:${dir}`,
        createOpenTropeStoryHookHandlers({
          getDirectory: () => dir,
          getConfig: () => otConfig,
        }),
      ),
    )

    const child = {
      agent: Agent.ID.make("narrative-writer"),
      location: { directory: AbsolutePath.make(dir) },
      model: { providerID: Provider.ID.make("newapi"), id: Model.ID.make("glm-5") },
    }

    // Turn 1: initial save
    const rawTurn1 = [
      "<think>推演这一章节奏</think>",
      "## 第3章 风起青萍",
      "",
      "夜雪落在青石巷口，陆知秋抬手拭去檐角冰霜。[PRESET_NOISE][CARD_NOISE]",
      "===【状态面板】===\n生命：100\n===",
    ].join("\n")

    const report1 = buildSubagentReport(rawTurn1)
    const enriched1 = await enrichSubagentCompletionReport(report1, child)

    const chapterPath = path.join(dir, "正文", "第003章_风起青萍.md")
    expect(fs.existsSync(chapterPath)).toBe(true)
    const saved1 = fs.readFileSync(chapterPath, "utf-8")
    expect(saved1).toContain("## 第3章 风起青萍")
    expect(saved1).toContain("夜雪落在青石巷口")
    expect(saved1).not.toContain("<think>")
    expect(saved1).not.toContain("[PRESET_NOISE]")
    expect(saved1).not.toContain("[CARD_NOISE]")
    expect(saved1).not.toContain("状态面板")

    const deliveredTexts: string[] = []
    await Effect.runPromise(
      SubagentCompletion.deliver(
        {
          synthetic: (notice) =>
            Effect.sync(() => {
              deliveredTexts.push(notice.text)
            }),
        },
        { completeBackground: () => Effect.void },
        enriched1,
      ),
    )
    expect(deliveredTexts.length).toBe(1)
    expect(deliveredTexts[0]).toContain('<background-result kind="subagent"')
    expect(deliveredTexts[0]).toContain("正文/第003章_风起青萍.md")
    expect(deliveredTexts[0]).toContain("chars)")

    // Turn 2: revise same chapter -> backs up Turn 1 to 正文/.history/
    const rawTurn2 = "## 第3章 风起青萍\n\n雪霁天晴，陆知秋推开钟表行木门，铜铃清响。"
    const enriched2 = await enrichSubagentCompletionReport(buildSubagentReport(rawTurn2), child)
    expect(enriched2.output).toContain("正文/第003章_风起青萍.md")
    expect(enriched2.output).toContain("正文/.history/第003章_风起青萍.")

    const historyFiles = fs.readdirSync(path.join(dir, "正文", ".history"))
    expect(historyFiles.length).toBe(1)
    expect(fs.readFileSync(path.join(dir, "正文", ".history", historyFiles[0]!), "utf-8")).toContain("夜雪落在青石巷口")
    expect(fs.readFileSync(chapterPath, "utf-8")).toContain("铜铃清响")
  })

  test("skips saving when stream_to_disk.enabled is false, non-narrative-writer agent, non-story dir, or NO_TEXT", async () => {
    const dir = makeStoryWorkspace("opentrope-core-autosave-skip-")
    const disabledConfig = {
      ...mergeOpenTropeConfig([]),
      stream_to_disk: {
        enabled: false,
        strip_host_tools: true,
        clamp_tool_turn_temperature: 0.7,
        strip_prefill_on_tool_turns: true,
      },
    }

    unregisters.push(
      OpenTropeHooks.register(
        `test.story.disabled:${dir}`,
        createOpenTropeStoryHookHandlers({
          getDirectory: () => dir,
          getConfig: () => disabledConfig,
        }),
      ),
    )

    const writerChild = {
      agent: Agent.ID.make("narrative-writer"),
      location: { directory: AbsolutePath.make(dir) },
      model: { providerID: Provider.ID.make("newapi"), id: Model.ID.make("glm-5") },
    }
    const disabledReport = buildSubagentReport("## 第1章 禁用测试\n\n不应落盘。")
    const disabledResult = await enrichSubagentCompletionReport(disabledReport, writerChild)
    expect(disabledResult).toBe(disabledReport)
    expect(fs.readdirSync(path.join(dir, "正文"))).toEqual([])

    // Non-narrative-writer subagent never auto-saves
    const architectChild = {
      agent: Agent.ID.make("story-architect"),
      location: { directory: AbsolutePath.make(dir) },
    }
    const architectReport = buildSubagentReport("## 第1章 大纲\n\n规划说明。", "Story Architect")
    expect(await enrichSubagentCompletionReport(architectReport, architectChild)).toBe(architectReport)

    // Non-story workspace never auto-saves
    const nonStoryDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-non-story-"))
    tempDirs.push(nonStoryDir)
    const nonStoryReport = buildSubagentReport("## 第1章 测试\n\n正文。")
    const nonStoryRes = await enrichSubagentCompletionReport(nonStoryReport, {
      agent: Agent.ID.make("narrative-writer"),
      location: { directory: AbsolutePath.make(nonStoryDir) },
    })
    expect(nonStoryRes).toBe(nonStoryReport)
    expect(fs.existsSync(path.join(nonStoryDir, "正文"))).toBe(false)

    // NO_TEXT sentinel never auto-saves
    const noTextReport = buildSubagentReport(SubagentCompletion.NO_TEXT)
    expect(await enrichSubagentCompletionReport(noTextReport, writerChild)).toBe(noTextReport)
  })

  test("commits chapter snapshot on state.db, honors settlement modes (Track A / Track B / off), emits SSE, and allows tavern fork", async () => {
    const dir = makeStoryWorkspace("opentrope-core-autosave-snap-")
    const store = new StoryStateStore({
      projectRoot: dir,
      initialVariables: createDefaultNovelSchema({
        position: { volume: 1, chapter: 1, story_time: "冬夜", scene: "山门" },
      }) as unknown as Record<string, never>,
    })
    store.close()

    const otConfig = {
      ...mergeOpenTropeConfig([]),
      settlement: "auto" as const,
    }
    unregisters.push(
      OpenTropeHooks.register(
        `test.story.snap:${dir}`,
        createOpenTropeStoryHookHandlers({
          getDirectory: () => dir,
          getConfig: () => otConfig,
        }),
      ),
    )

    let logisticsCalls = 0
    setOpenTropeServiceLlmHooks({
      resolveSlotModel: (slot) => (slot === "logistics" ? "mock/logistics-fast" : undefined),
      logisticsComplete: async () => {
        logisticsCalls += 1
        return JSON.stringify({
          patches: [
            { op: "replace", path: "/position/scene", value: "青萍渡口" },
            { op: "add", path: "/chapter4_settled", value: true },
          ],
          summary: {
            title: "青萍渡口",
            text: "第4章完成：陆知秋在青萍渡口拾得断剑。",
            keyFacts: ["陆知秋在青萍渡口石缝中抽出半截断剑"],
          },
        })
      },
    })

    const sseEvents: OpenTropeSseEvent[] = []
    unregisters.push(openTropeEventHub.subscribe((event) => sseEvents.push(event), dir))

    const child = {
      agent: Agent.ID.make("narrative-writer"),
      location: { directory: AbsolutePath.make(dir) },
      model: { providerID: Provider.ID.make("newapi"), id: Model.ID.make("glm-5") },
    }

    // 1. Track A inline <UpdateVariable>: commits chapter snapshot + applies inline patch with ZERO logistics calls
    const rawInline = [
      "## 第3章 雪夜拾灯",
      "",
      "陆知秋踏雪步入南市灯巷，手中紧握半枚铜符。",
      "<UpdateVariable>",
      '[{"op":"replace","path":"/position/scene","value":"南市灯巷"},{"op":"add","path":"/inline_token","value":"半枚铜符"}]',
      "</UpdateVariable>",
    ].join("\n")

    const enrichedInline = await enrichSubagentCompletionReport(buildSubagentReport(rawInline), child)
    await waitForPendingSettlements()
    expect(enrichedInline.output).toContain("Committed snapshot:")
    expect(logisticsCalls).toBe(0)

    const savedChapter3 = fs.readFileSync(path.join(dir, "正文", "第003章_雪夜拾灯.md"), "utf-8")
    expect(savedChapter3).not.toContain("<UpdateVariable>")

    const branches1 = await getStoryBranches({ dir })
    const chapter3Snap = branches1.chapterSnapshots.find((s) => s.chapterNumber === 3)
    expect(chapter3Snap).toBeDefined()
    const chapter3SnapshotId = chapter3Snap!.snapshotId

    const state1 = await getStoryState({ dir, branch: "main" })
    expect((state1.variables.position as Record<string, unknown>).scene).toBe("南市灯巷")
    expect(state1.variables.inline_token).toBe("半枚铜符")
    expect(chapter3SnapshotId).toBeDefined()
    expect(sseEvents.some((e) => e.type === "opentrope.outline.updated")).toBe(true)
    expect(sseEvents.some((e) => e.type === "opentrope.state.updated")).toBe(true)
    expect(sseEvents.some((e) => e.type === "opentrope.branch.updated")).toBe(true)

    // Immediately fork a tavern branch from the committed chapter snapshot!
    const forked = await forkStoryBranch({
      dir,
      branchName: "ch3-what-if",
      fromSnapshotId: chapter3SnapshotId,
    })
    expect(forked.ok).toBe(true)
    expect(forked.branch.name).toBe("ch3-what-if")

    // 2. Track B auto fallback (no inline tags): triggers background logistics settlement
    const rawTrackB = "## 第4章 青萍渡口\n\n晨雾散尽，陆知秋立于青萍渡口，从石缝中抽出半截断剑。"
    const enrichedTrackB = await enrichSubagentCompletionReport(buildSubagentReport(rawTrackB), child)
    expect(enrichedTrackB.output).toContain("Committed snapshot:")
    await waitForPendingSettlements()
    expect(logisticsCalls).toBeGreaterThan(0)

    const branches2 = await getStoryBranches({ dir })
    expect(branches2.chapterSnapshots.some((s) => s.chapterNumber === 4)).toBe(true)
    const state2 = await getStoryState({ dir, branch: "main" })
    expect((state2.variables.position as Record<string, unknown>).scene).toBe("青萍渡口")
    expect(state2.variables.chapter4_settled).toBe(true)
    expect(fs.existsSync(path.join(dir, "追踪", "variables.current.json"))).toBe(true)
    expect(fs.existsSync(path.join(dir, "追踪", "summaries.md"))).toBe(true)
    expect(fs.readFileSync(path.join(dir, "追踪", "summaries.md"), "utf-8")).toContain("陆知秋在青萍渡口拾得断剑")

    // 3. settlement: "off" skips both Track A and Track B while still committing chapter snapshot
    while (unregisters.length > 0) unregisters.pop()!()
    const offCallsBefore = logisticsCalls
    unregisters.push(
      OpenTropeHooks.register(
        `test.story.off:${dir}`,
        createOpenTropeStoryHookHandlers({
          getDirectory: () => dir,
          getConfig: () => ({ ...mergeOpenTropeConfig([]), settlement: "off" as const }),
        }),
      ),
    )
    const rawOff = [
      "## 第5章 静默落盘",
      "",
      "风雪骤停，城门紧闭。",
      '<UpdateVariable>[{"op":"add","path":"/should_not_apply","value":true}]</UpdateVariable>',
    ].join("\n")
    await enrichSubagentCompletionReport(buildSubagentReport(rawOff), child)
    await waitForPendingSettlements()
    expect(logisticsCalls).toBe(offCallsBefore)

    const branches3 = await getStoryBranches({ dir })
    expect(branches3.chapterSnapshots.some((s) => s.chapterNumber === 5)).toBe(true)
    const state3 = await getStoryState({ dir, branch: "main" })
    expect(state3.variables.should_not_apply).toBeUndefined()
  })
})
