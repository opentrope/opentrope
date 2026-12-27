import { describe, expect, test } from "bun:test"
import {
  hasOpenTropeHubCommand,
  OPENTROPE_HUB_COMMAND_ID,
  openTropeLocaleText,
  resolveOpenTropeModelSlotForAgent,
  triggerOpenTropeHub,
} from "./opentrope-hub"

describe("OpenTrope Desktop hub bridge", () => {
  test("triggers story.hub command when registered and degrades cleanly when absent", () => {
    const triggered: string[] = []

    const available = {
      title: (id: string) => (id === OPENTROPE_HUB_COMMAND_ID ? "Open Provider & Model Hub" : undefined),
      trigger: (id: string) => {
        triggered.push(id)
      },
    }

    expect(hasOpenTropeHubCommand(available)).toBe(true)
    expect(triggerOpenTropeHub(available)).toBe(true)
    expect(triggered).toEqual([OPENTROPE_HUB_COMMAND_ID])

    const absent = {
      title: () => undefined,
      trigger: (id: string) => {
        triggered.push(id)
      },
    }

    expect(hasOpenTropeHubCommand(absent)).toBe(false)
    expect(triggerOpenTropeHub(absent)).toBe(false)
    expect(triggered).toEqual([OPENTROPE_HUB_COMMAND_ID])
  })

  test("resolves main / planner slots for story modes and skips build or non-story workspaces", () => {
    const storyAgents = [{ name: "write" }, { name: "plan" }, { name: "tavern" }, { name: "build" }]
    const codingAgents = [{ name: "build" }, { name: "plan" }]

    expect(resolveOpenTropeModelSlotForAgent("write", storyAgents)).toEqual({ mode: "write", slot: "main" })
    expect(resolveOpenTropeModelSlotForAgent("tavern", storyAgents)).toEqual({ mode: "tavern", slot: "main" })
    expect(resolveOpenTropeModelSlotForAgent("plan", storyAgents)).toEqual({ mode: "plan", slot: "planner" })
    expect(resolveOpenTropeModelSlotForAgent("build", storyAgents)).toBeUndefined()
    expect(resolveOpenTropeModelSlotForAgent("plan", codingAgents)).toBeUndefined()
    expect(resolveOpenTropeModelSlotForAgent(undefined, storyAgents)).toBeUndefined()
  })

  test("selects zh vs en copy by locale prefix", () => {
    expect(openTropeLocaleText("en", "Open Hub", "打开中心")).toBe("Open Hub")
    expect(openTropeLocaleText("zh", "Open Hub", "打开中心")).toBe("打开中心")
    expect(openTropeLocaleText("zh-CN", "Open Hub", "打开中心")).toBe("打开中心")
  })
})
