export * as OpenTropeModesPlugin from "./modes-plugin.js"

import { Message } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import { routeSkillIntent } from "@opentrope/story-core"
import { Effect } from "effect"
import { Agent } from "../agent.js"
import { Config } from "../config.js"
import { Location } from "../location.js"
import {
  applyCreativeTurnToSessionContext,
  PRIMARY_MODE_SPECS,
  registry as OpenTropeHookRegistry,
  resolvePrimaryMode,
} from "./hooks.js"
import { matchPresetBinding, mergeOpenTropeConfig } from "./slots.js"

const PLAN_ID = Agent.ID.make("plan")
const WRITE_ID = Agent.ID.make("write")
const TAVERN_ID = Agent.ID.make("tavern")

/**
 * Registers OpenTrope's 3 primary modes (`plan`, `write`, `tavern`) and bridges
 * `OpenTropeHooks` (`Stream-to-Disk` + scoped prompt assembly) into OpenCode's session context hook.
 */
export const Plugin = define({
  id: "opentrope.modes",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const location = yield* Location.Service

    yield* ctx.agent.transform((editor) => {
      // Enhance `plan` mode with OpenTrope's physical read-only guard on 正文/
      editor.update(PLAN_ID, (item) => {
        item.permissions.push(
          { action: "edit", resource: "设定/**", effect: "allow" },
          { action: "edit", resource: "大纲/**", effect: "allow" },
          { action: "edit", resource: ".opentrope/**", effect: "allow" },
          { action: "edit", resource: "正文/**", effect: "deny" },
          { action: "edit", resource: "**/正文/**", effect: "deny" },
        )
      })

      // Register `write` primary mode (long-form chapter drafting on main timeline)
      editor.update(WRITE_ID, (item) => {
        item.name = Agent.Name.make(PRIMARY_MODE_SPECS.write.name)
        item.description = PRIMARY_MODE_SPECS.write.description
        item.mode = "primary"
        item.permissions.push({ action: "question", resource: "*", effect: "allow" })
      })

      // Register `tavern` primary mode (CoW branch-forked RP theater; never mutates 正文/ directly)
      editor.update(TAVERN_ID, (item) => {
        item.name = Agent.Name.make(PRIMARY_MODE_SPECS.tavern.name)
        item.description = PRIMARY_MODE_SPECS.tavern.description
        item.mode = "primary"
        item.permissions.push(
          { action: "question", resource: "*", effect: "allow" },
          { action: "edit", resource: "正文/**", effect: "deny" },
          { action: "edit", resource: "**/正文/**", effect: "deny" },
          { action: "edit", resource: "追踪/branches/**", effect: "allow" },
        )
      })
    })

    // Bridge OpenTropeHooks into OpenCode's `session.context` lifecycle hook
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (OpenTropeHookRegistry.list().length === 0) return
        const entries = yield* config.entries()
        const otConfig = mergeOpenTropeConfig(entries)
        const modeSpec = resolvePrimaryMode(event.agent) ?? resolvePrimaryMode(otConfig.mode)
        const presetBinding = matchPresetBinding(
          otConfig.preset_bindings,
          String(event.model.providerID),
          String(event.model.id),
        )

        const activeSkills = detectActiveStorySkills(
          event.system.map((part) => part.text),
          event.messages,
        )

        const transformed = yield* Effect.promise(() =>
          OpenTropeHookRegistry.runTransformScopedPrompt({
            sessionID: String(event.sessionID),
            agentID: String(event.agent),
            directory: String(location.directory),
            mode: modeSpec?.id,
            providerID: String(event.model.providerID),
            modelID: String(event.model.id),
            activeSkills,
            presetBinding,
            system: event.system.map((part) => part.text),
            messages: event.messages,
          }),
        )

        const directive = yield* Effect.promise(() =>
          OpenTropeHookRegistry.runBeforeCreativeGeneration({
            sessionID: String(event.sessionID),
            agentID: String(event.agent),
            directory: String(location.directory),
            mode: modeSpec?.id,
            providerID: String(event.model.providerID),
            modelID: String(event.model.id),
            activeSkills,
            presetBinding: transformed?.activePresetBinding ?? presetBinding,
            hasHostTools: Object.keys(event.tools).length > 0,
          }),
        )

        if (directive) {
          applyCreativeTurnToSessionContext(
            event,
            {
              ...directive,
              ...(transformed?.system && !directive.system ? { system: transformed.system } : {}),
              ...(transformed?.messages && !directive.messages ? { messages: transformed.messages } : {}),
            },
            otConfig.stream_to_disk,
          )
        } else if (transformed?.applyPreset) {
          applyCreativeTurnToSessionContext(
            event,
            {
              streamToDisk: false,
              system: transformed.system,
              messages: transformed.messages,
            },
            otConfig.stream_to_disk,
          )
        }
      }),
    )
  }),
})

function detectActiveStorySkills(
  system: readonly string[],
  messages: readonly { readonly role: string }[],
): string[] {
  const detected = new Set<string>()
  const tagRegex = /<skill_content\s+name="([a-z0-9-]+)"/gi
  const scanText = (text: string) => {
    let match: RegExpExecArray | null
    while ((match = tagRegex.exec(text)) !== null) {
      if (match[1]) detected.add(match[1].toLowerCase())
    }
  }
  for (const part of system) scanText(part)

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    let text = ""
    try {
      text = Message.text(msg as Parameters<typeof Message.text>[0])
    } catch {
      continue
    }
    scanText(text)
    if (msg.role === "user") {
      const routed = routeSkillIntent(text)
      if (routed) detected.add(routed)
      break
    }
  }
  return Array.from(detected)
}
