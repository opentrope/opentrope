import { afterEach, describe, expect } from "bun:test"
import { Message, SystemPart, ToolFailure } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { Location } from "@opencode/core/location"
import { OpenTropeHooks, OpenTropeModesPlugin, STORY_HOOK_ID, createOpenTropeStoryHookHandlers, inheritOpenTropeSessionMetadata, importStoryPreset, initStoryWorkspace, mergeOpenTropeConfig } from "@opencode/core/opentrope"
import { Permission } from "@opencode/core/permission"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { Plugin } from "@opencode/core/plugin"
import { AgentPlugin } from "@opencode/core/plugin/agent"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { PlanPlugin } from "@opencode/core/plugin/plan"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { AbsolutePath } from "@opencode/core/schema"
import { Event as ConfigEvent } from "@opencode/schema/config"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { Tool } from "@opencode/schema/tool"
import { Effect, Option } from "effect"
import { drain } from "./lib/clock.js"
import { testEffect } from "./lib/effect.js"
import { PluginTestLayer } from "./plugin/fixture.js"

const it = testEffect(PluginTestLayer)

afterEach(() => {
  OpenTropeHooks.clear()
})

describe("OpenTropeModesPlugin — write default, PlanPlugin override, slot wiring, and build/utility isolation", () => {
  it.effect("promotes write as default agent, overrides PlanPlugin on plan, and wires 3-tier model slots", () =>
    Effect.gen(function* () {
      const agents = yield* Agent.Service
      const plugin = yield* Plugin.Service
      const config = yield* Config.Test
      const bus = yield* Bus.Service
      const host = yield* PluginHost.make(plugin, "test")

      yield* AgentPlugin.Plugin.effect(host)
      yield* PlanPlugin.Plugin.effect(host)
      yield* OpenTropeModesPlugin.effect(host)

      // Default primary agent must be `write`
      const selected = yield* agents.select()
      expect(String(selected.id)).toBe("write")

      // `plan` must allow 设定/**, 大纲/**, .opentrope/** and deny 正文/** without .opencode/plan instructions
      const planInfo = yield* agents.get(Agent.ID.make("plan"))
      expect(planInfo).toBeDefined()
      const selectedInstr = typeof planInfo?.instructions === "object" ? planInfo.instructions.selected : ""
      expect(selectedInstr).toContain("设定/**")
      expect(selectedInstr).not.toContain(".opencode/plan")
      const planPolicy = PermissionPolicy.fromRules(planInfo!.permissions)
      expect(PermissionPolicy.evaluate(planPolicy, "edit", "设定/角色.md").effect).toBe("allow")
      expect(PermissionPolicy.evaluate(planPolicy, "edit", "大纲/总纲.md").effect).toBe("allow")
      expect(PermissionPolicy.evaluate(planPolicy, "edit", ".opentrope/notes.md").effect).toBe("allow")
      expect(PermissionPolicy.evaluate(planPolicy, "edit", "正文/第001章.md").effect).toBe("deny")

      // Configure 3-tier slots and reload
      yield* config.setEntries([
        Option.getOrThrow(
          Config.parseInline(
            JSON.stringify({
              opentrope: {
                models: {
                  main: "newapi/glm-5",
                  planner: "newapi/gemini-pro",
                  logistics: "newapi/gemini-flash",
                },
              },
            }),
          ),
        ),
      ])
      yield* bus.publish(ConfigEvent.Updated, {})
      yield* drain

      const writeUpdated = yield* agents.get(Agent.ID.make("write"))
      const planUpdated = yield* agents.get(Agent.ID.make("plan"))
      const titleUpdated = yield* agents.get(Agent.ID.make("title"))
      expect(`${writeUpdated?.model?.providerID}/${writeUpdated?.model?.id}`).toBe("newapi/glm-5")
      expect(`${planUpdated?.model?.providerID}/${planUpdated?.model?.id}`).toBe("newapi/gemini-pro")
      expect(`${titleUpdated?.model?.providerID}/${titleUpdated?.model?.id}`).toBe("newapi/gemini-flash")

      // Verify PlanPlugin BlockedError rewrite in tool.execute.after
      const hooks = yield* PluginHooks.Service
      const blocked = new ToolFailure({
        message: "Cannot use write to modify files outside the Plan directory: /tmp/.opencode/plan",
        error: new Permission.BlockedError({ rules: [], permission: "write", resources: ["正文/第001章.md"] }),
      })
      const afterEvent = {
        tool: "write",
        codemode: false,
        input: { filePath: "正文/第001章.md" },
        sessionID: Session.ID.make("ses_plan_err"),
        agent: Agent.ID.make("plan"),
        messageID: SessionMessage.ID.make("msg_plan_err"),
        id: Tool.CallID.make("call_plan_err"),
        status: "error" as const,
        error: blocked,
      }
      yield* hooks.trigger("tool", "execute.after", afterEvent)
      expect(afterEvent.error.message).toContain("设定/**")
      expect(afterEvent.error.message).toContain("正文/**")
    }),
  )

  it.effect("inherits 2-level subagent + title/compaction scope while isolating build sessions from otConfig.mode", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const locationSvc = yield* Location.Service
      const plugin = yield* Plugin.Service
      const config = yield* Config.Test
      const hooks = yield* PluginHooks.Service
      const host = yield* PluginHost.make(plugin, "test")

      const dir = String(locationSvc.directory)
      yield* Effect.promise(async () => {
        await initStoryWorkspace({ dir, title: "北境", genre: "奇幻", protagonistName: "苏言" })
        await importStoryPreset({
          dir,
          fileName: "north.preset.json",
          presetJson: {
            name: "NorthPreset",
            prompts: [
              { identifier: "main", name: "Main", role: "system", content: "【北境预设注入】叙事框架。", enabled: true },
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
      })

      yield* config.setEntries([
        Option.getOrThrow(
          Config.parseInline(
            JSON.stringify({
              opentrope: {
                mode: "write",
                build_preset: "off",
              },
            }),
          ),
        ),
      ])

      const unregister = OpenTropeHooks.register(
        `${STORY_HOOK_ID}:${dir}`,
        createOpenTropeStoryHookHandlers({
          getDirectory: () => dir,
          getConfig: () => mergeOpenTropeConfig([]),
        }),
      )

      try {
        yield* OpenTropeModesPlugin.effect(host)

        const model = { providerID: Provider.ID.make("newapi"), id: Model.ID.make("glm-5") }
        const location = { directory: AbsolutePath.make(dir) }

        // 1. Write root -> Level 1 general -> Level 2 explore + title utility call
        const writeRoot = yield* sessions.create({ location, agent: Agent.ID.make("write"), model })
        const writeChild1 = yield* sessions.create({
          parentID: writeRoot.id,
          agent: Agent.ID.make("general"),
          model,
          metadata: inheritOpenTropeSessionMetadata(writeRoot),
        })
        const writeChild2 = yield* sessions.create({
          parentID: writeChild1.id,
          agent: Agent.ID.make("explore"),
          model,
          metadata: inheritOpenTropeSessionMetadata(writeChild1),
        })

        const l2Ctx = {
          sessionID: writeChild2.id,
          agent: Agent.ID.make("explore"),
          model,
          system: [SystemPart.make("Explore files")],
          messages: [Message.make({ role: "user", content: "Scan settings" })],
          tools: {},
          options: {},
        }
        yield* hooks.trigger("session", "context", l2Ctx)
        expect(l2Ctx.system.map((s) => s.text).join("\n")).toContain("【北境预设注入】")

        // session.title has NO `agent` or `tools` on event, must still inherit rootMode="write"
        const writeTitle = {
          sessionID: writeRoot.id,
          model,
          system: [SystemPart.make("Name session")],
          messages: [Message.make({ role: "user", content: "Write chapter 1" })],
          options: {},
        }
        yield* hooks.trigger("session", "title", writeTitle)
        expect(writeTitle.system.map((s) => s.text).join("\n")).toContain("【北境预设注入】")

        // 2. Build root -> Level 1 general -> Level 2 explore + title utility call MUST stay 100% exempt!
        const buildRoot = yield* sessions.create({ location, agent: Agent.ID.make("build"), model })
        const buildChild1 = yield* sessions.create({
          parentID: buildRoot.id,
          agent: Agent.ID.make("general"),
          model,
          metadata: inheritOpenTropeSessionMetadata(buildRoot),
        })
        const buildChild2 = yield* sessions.create({
          parentID: buildChild1.id,
          agent: Agent.ID.make("explore"),
          model,
          metadata: inheritOpenTropeSessionMetadata(buildChild1),
        })

        const buildCtx = {
          sessionID: buildChild2.id,
          agent: Agent.ID.make("explore"),
          model,
          system: [SystemPart.make("Explore code")],
          messages: [Message.make({ role: "user", content: "Inspect tsconfig" })],
          tools: {},
          options: {},
        }
        yield* hooks.trigger("session", "context", buildCtx)
        expect(buildCtx.system.map((s) => s.text).join("\n")).not.toContain("【北境预设注入】")

        const buildTitle = {
          sessionID: buildRoot.id,
          model,
          system: [SystemPart.make("Name build session")],
          messages: [Message.make({ role: "user", content: "Fix lint warning" })],
          options: {},
        }
        yield* hooks.trigger("session", "title", buildTitle)
        expect(buildTitle.system.map((s) => s.text).join("\n")).not.toContain("【北境预设注入】")
      } finally {
        unregister()
      }
    }),
  )

  it.effect("honors configured opentrope.mode as default agent and keeps build selectable", () =>
    Effect.gen(function* () {
      const agents = yield* Agent.Service
      const plugin = yield* Plugin.Service
      const config = yield* Config.Test
      const bus = yield* Bus.Service
      const host = yield* PluginHost.make(plugin, "test")

      yield* config.setEntries([
        Option.getOrThrow(
          Config.parseInline(
            JSON.stringify({
              opentrope: {
                mode: "plan",
              },
            }),
          ),
        ),
      ])

      yield* AgentPlugin.Plugin.effect(host)
      yield* PlanPlugin.Plugin.effect(host)
      yield* OpenTropeModesPlugin.effect(host)

      const initial = yield* agents.select()
      expect(String(initial.id)).toBe("plan")

      const listed = yield* agents.list()
      expect(listed[0]?.id).toBe(Agent.ID.make("plan"))
      expect(listed.some((item) => item.id === Agent.ID.make("build") && !item.hidden)).toBe(true)

      yield* config.setEntries([
        Option.getOrThrow(
          Config.parseInline(
            JSON.stringify({
              opentrope: {
                mode: "tavern",
              },
            }),
          ),
        ),
      ])
      yield* bus.publish(ConfigEvent.Updated, {})
      yield* drain

      const afterTavern = yield* agents.select()
      expect(String(afterTavern.id)).toBe("tavern")

      yield* config.setEntries([])
      yield* bus.publish(ConfigEvent.Updated, {})
      yield* drain

      const afterUnset = yield* agents.select()
      expect(String(afterUnset.id)).toBe("write")
    }),
  )
})
