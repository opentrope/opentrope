import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { Agent } from "../src/agent.js"
import { Model } from "../src/model.js"
import {
  OpenTropeHooks,
  createOpenTropeStoryHookHandlers,
  enrichSubagentCompletionReport,
  mergeOpenTropeConfig,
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

afterEach(() => {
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
})
