export * as OpenTropeModesPlugin from "./modes-plugin.js"

import { Message, ToolFailure } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionRequest, SessionRequestKind } from "@opencode/plugin/effect/session"
import { routeSkillIntent } from "@opentrope/story-core"
import { Effect, Option, Stream } from "effect"
import { Agent } from "../agent.js"
import { Config } from "../config.js"
import { Location } from "../location.js"
import { Model } from "../model.js"
import { Permission } from "../permission.js"
import { Provider } from "../provider.js"
import { Session } from "../session.js"
import {
  OPENTROPE_SESSION_METADATA_KEY,
  PRIMARY_MODE_SPECS,
  applyCreativeTurnToSessionContext,
  hasStructuredMessageParts,
  normalizeStoryOrBuildMode,
  readOpenTropeSessionMetadata,
  registry as OpenTropeHookRegistry,
  type AllStoryModes,
  type MutableSessionHookView,
  type TurnSessionKind,
} from "./hooks.js"
import {
  extractDefaultModelFromEntries,
  matchPresetBinding,
  mergeOpenTropeConfig,
  resolveSlotForAgent,
  type MergedOpenTropeConfig,
  type ModelSelectionRef,
  type OpenTropeSlotConfigInput,
} from "./slots.js"

const BUILD_ID = Agent.ID.make("build")
const PLAN_ID = Agent.ID.make("plan")
const WRITE_ID = Agent.ID.make("write")
const TAVERN_ID = Agent.ID.make("tavern")
const COMPACTION_ID = Agent.ID.make("compaction")
const TITLE_ID = Agent.ID.make("title")
const SUMMARY_ID = Agent.ID.make("summary")

function applySlotModel(
  item: { model?: { providerID: Provider.ID; id: Model.ID; variant?: Model.VariantID } },
  slotInput: OpenTropeSlotConfigInput,
  agentKey: string,
): void {
  const resolved = resolveSlotForAgent(slotInput, agentKey)
  if (!resolved || resolved.resolvedFrom === "default_model") return
  item.model = {
    providerID: Provider.ID.make(resolved.selection.providerID),
    id: Model.ID.make(resolved.selection.model),
    ...(resolved.selection.variant !== undefined
      ? { variant: Model.VariantID.make(resolved.selection.variant) }
      : {}),
  }
}

/**
 * Registers OpenTrope's 3 primary modes (`plan`, `write`, `tavern`) with `write` as default,
 * keeps `build` isolated, overrides `PlanPlugin` conflicts, wires 3-tier slots, tracks active
 * skills, and bridges `OpenTropeHooks` across `context`, `compaction`, `generate`, and `title`.
 */
export const Plugin = define({
  id: "opentrope.modes",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const location = yield* Location.Service
    const sessions = Option.getOrUndefined(yield* Effect.serviceOption(Session.Service))

    const latestConfigState: { otConfig: MergedOpenTropeConfig; defaultModel?: ModelSelectionRef } = {
      otConfig: mergeOpenTropeConfig([]),
    }

    const refreshConfig = Effect.fn("OpenTropeModesPlugin.refreshConfig")(function* () {
      const entries = yield* config.entries()
      latestConfigState.otConfig = mergeOpenTropeConfig(entries)
      latestConfigState.defaultModel = extractDefaultModelFromEntries(entries)
    })

    yield* refreshConfig()

    yield* ctx.agent.transform((editor) => {
      const slotInput: OpenTropeSlotConfigInput = {
        ...(latestConfigState.defaultModel ? { model: latestConfigState.defaultModel } : {}),
        opentrope: { models: latestConfigState.otConfig.models },
      }

      // Keep `build` as a preset-free engineering agent (subject to `opentrope.build_preset`)
      if (editor.get(BUILD_ID)) {
        editor.update(BUILD_ID, (item) => {
          item.description =
            "Preset-free engineering agent. Runs coding and tool workflows isolated from creative presets unless configured via opentrope.build_preset."
        })
      }

      // Override `PlanPlugin` with OpenTrope's planning boundaries: 设定/**, 大纲/**, .opentrope/** writable; 正文/** denied
      editor.update(PLAN_ID, (item) => {
        item.name = Agent.Name.make(PRIMARY_MODE_SPECS.plan.name)
        item.description = PRIMARY_MODE_SPECS.plan.description
        item.mode = "primary"
        item.instructions = {
          selected: [
            "You are in OpenTrope Plan mode (outline & worldbuilding design).",
            "You may freely create and update files under 设定/**, 大纲/**, and .opentrope/**.",
            "Do NOT modify chapter prose under 正文/** (read-only protected in Plan mode).",
            "If the user asks to draft or edit prose under 正文/**, explain the Plan boundary and suggest switching to Write mode.",
          ].join("\n"),
          unselected: "You are no longer in Plan mode; Plan mode write boundaries no longer apply.",
        }
        item.permissions = item.permissions.filter((rule) => !rule.resource.includes(".opencode"))
        item.permissions.push(
          { action: "edit", resource: "设定/**", effect: "allow" },
          { action: "edit", resource: "大纲/**", effect: "allow" },
          { action: "edit", resource: ".opentrope/**", effect: "allow" },
          { action: "edit", resource: "正文/**", effect: "deny" },
          { action: "edit", resource: "**/正文/**", effect: "deny" },
        )
        applySlotModel(item, slotInput, "plan")
      })

      // Register `write` primary mode and default to `opentrope.mode` when configured (fallback: `write`)
      editor.update(WRITE_ID, (item) => {
        item.name = Agent.Name.make(PRIMARY_MODE_SPECS.write.name)
        item.description = PRIMARY_MODE_SPECS.write.description
        item.mode = "primary"
        item.permissions.push({ action: "question", resource: "*", effect: "allow" })
        applySlotModel(item, slotInput, "write")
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
        applySlotModel(item, slotInput, "tavern")
      })

      const defaultModeId =
        latestConfigState.otConfig.mode === "plan"
          ? PLAN_ID
          : latestConfigState.otConfig.mode === "tavern"
            ? TAVERN_ID
            : WRITE_ID
      editor.default(defaultModeId)

      // Wire `logistics` model slot onto built-in utility agents if already registered
      for (const utilId of [COMPACTION_ID, TITLE_ID, SUMMARY_ID] as const) {
        if (!editor.get(utilId)) continue
        editor.update(utilId, (item) => {
          applySlotModel(item, slotInput, String(utilId))
        })
      }
    })

    yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
      Stream.runForEach(() => refreshConfig().pipe(Effect.andThen(ctx.agent.reload()))),
      Effect.forkScoped({ startImmediately: true }),
    )

    // Rewrite leftover PlanPlugin error messages and record loaded story skills in session metadata
    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        if (
          event.agent === PLAN_ID &&
          event.status === "error" &&
          (event.tool === "edit" || event.tool === "write" || event.tool === "patch") &&
          (event.error.error instanceof Permission.BlockedError ||
            event.error.message.includes("Plan directory"))
        ) {
          event.error = new ToolFailure({
            message: `Plan mode only allows editing 设定/**, 大纲/**, and .opentrope/**; prose under 正文/** is read-only. Switch to Write mode to use ${event.tool} on prose files.`,
          })
          return
        }

        if (event.tool === "skill" && event.status === "completed" && sessions) {
          const metaSkill =
            event.result.metadata && typeof event.result.metadata === "object"
              ? (event.result.metadata as Record<string, unknown>).name
              : undefined
          const inputSkill =
            event.input && typeof event.input === "object" ? (event.input as Record<string, unknown>).id : undefined
          const skillName =
            typeof metaSkill === "string" && metaSkill.trim()
              ? metaSkill.trim().toLowerCase()
              : typeof inputSkill === "string" && inputSkill.trim()
                ? inputSkill.trim().toLowerCase()
                : undefined
          if (!skillName) return

          const session = Option.getOrUndefined(yield* sessions.get(event.sessionID).pipe(Effect.option))
          if (!session) return
          const existing = readOpenTropeSessionMetadata(session)
          const mergedSkills = Array.from(new Set([...(existing?.activeSkills ?? []), skillName]))
          const sessionAgentStr = String(session.agent).trim()
          const rootMode = existing?.rootMode ?? normalizeStoryOrBuildMode(sessionAgentStr)
          const rootAgent = existing?.rootAgent ?? (sessionAgentStr || undefined)
          yield* sessions
            .setMetadata({
              sessionID: event.sessionID,
              metadata: {
                ...(session.metadata ?? {}),
                [OPENTROPE_SESSION_METADATA_KEY]: {
                  ...(rootMode ? { rootMode } : {}),
                  ...(rootAgent ? { rootAgent } : {}),
                  ...(existing?.parentAgent ? { parentAgent: existing.parentAgent } : {}),
                  activeSkills: mergedSkills,
                },
              },
            })
            .pipe(Effect.ignore)
        }
      }),
    )

    const runOpenTropeSessionHook = (requestKind: SessionRequestKind, event: SessionRequest) =>
      Effect.gen(function* () {
        if (OpenTropeHookRegistry.list().length === 0) return
        const entries = yield* config.entries()
        const otConfig = mergeOpenTropeConfig(entries)
        const session = sessions
          ? Option.getOrUndefined(yield* sessions.get(event.sessionID).pipe(Effect.option))
          : undefined
        const sessionMeta = readOpenTropeSessionMetadata(session)
        const eventAgent = "agent" in event ? String(event.agent) : undefined
        const sessionAgent = session?.agent ? String(session.agent) : undefined
        const effectiveAgent = eventAgent ?? sessionAgent ?? ""

        // Strict build isolation: build (or any child/utility rooted in build) NEVER falls back to otConfig.mode
        const isBuildOwning =
          sessionMeta?.rootMode === "build" ||
          normalizeStoryOrBuildMode(eventAgent) === "build" ||
          (requestKind !== "primary" && normalizeStoryOrBuildMode(sessionAgent) === "build")

        const owningMode: AllStoryModes | undefined = isBuildOwning
          ? "build"
          : (sessionMeta?.rootMode ??
            normalizeStoryOrBuildMode(eventAgent) ??
            normalizeStoryOrBuildMode(sessionAgent) ??
            otConfig.mode)

        const presetBinding = matchPresetBinding(
          otConfig.preset_bindings,
          String(event.model.providerID),
          String(event.model.id),
        )

        const activeSkills = Array.from(
          new Set([
            ...(sessionMeta?.activeSkills ?? []),
            ...detectActiveStorySkills(
              event.system.map((part) => part.text),
              event.messages,
            ),
          ]),
        )

        const hasHostTools = "tools" in event ? Object.keys((event as { tools: Record<string, unknown> }).tools).length > 0 : false
        const hasStructuredMessages = hasStructuredMessageParts(event.messages)
        const sessionKind: TurnSessionKind =
          requestKind !== "primary" ? "utility" : session?.parentID ? "subagent" : "main"

        const transformed = yield* Effect.promise(() =>
          OpenTropeHookRegistry.runTransformScopedPrompt({
            sessionID: String(event.sessionID),
            agentID: effectiveAgent,
            directory: String(location.directory),
            mode: owningMode,
            rootMode: sessionMeta?.rootMode ?? owningMode,
            buildPreset: otConfig.build_preset,
            sessionKind,
            requestKind,
            providerID: String(event.model.providerID),
            modelID: String(event.model.id),
            activeSkills,
            presetBinding,
            hasHostTools,
            hasStructuredMessages,
            system: event.system.map((part) => part.text),
            messages: event.messages,
          }),
        )

        const directive = yield* Effect.promise(() =>
          OpenTropeHookRegistry.runBeforeCreativeGeneration({
            sessionID: String(event.sessionID),
            agentID: effectiveAgent,
            directory: String(location.directory),
            mode: owningMode,
            rootMode: sessionMeta?.rootMode ?? owningMode,
            buildPreset: otConfig.build_preset,
            sessionKind,
            requestKind,
            providerID: String(event.model.providerID),
            modelID: String(event.model.id),
            activeSkills,
            presetBinding: transformed?.activePresetBinding ?? presetBinding,
            hasHostTools,
            hasStructuredMessages,
          }),
        )

        const sessionView: MutableSessionHookView =
          "tools" in event
            ? (event as unknown as MutableSessionHookView)
            : {
                system: event.system,
                messages: event.messages,
                tools: {},
                options: event.options,
              }

        if (directive) {
          applyCreativeTurnToSessionContext(
            sessionView,
            {
              ...directive,
              ...(transformed?.mode && !directive.executionMode ? { executionMode: transformed.mode } : {}),
              ...(transformed?.system && !directive.system ? { system: transformed.system } : {}),
              ...(transformed?.appendSystem && !directive.appendSystem
                ? { appendSystem: transformed.appendSystem }
                : {}),
              ...(transformed?.messages && !directive.messages ? { messages: transformed.messages } : {}),
            },
            otConfig.stream_to_disk,
          )
        } else if (transformed?.applyPreset) {
          applyCreativeTurnToSessionContext(
            sessionView,
            {
              streamToDisk: false,
              ...(transformed.mode ? { executionMode: transformed.mode } : {}),
              ...(transformed.system ? { system: transformed.system } : {}),
              ...(transformed.appendSystem ? { appendSystem: transformed.appendSystem } : {}),
              ...(transformed.messages ? { messages: transformed.messages } : {}),
            },
            otConfig.stream_to_disk,
          )
        }

        event.system = sessionView.system
        event.messages = sessionView.messages
      })

    // Bridge OpenTropeHooks into OpenCode's primary + utility session lifecycle hooks
    yield* ctx.session.hook("context", (event) => runOpenTropeSessionHook("primary", event))
    yield* ctx.session.hook("compaction", (event) => runOpenTropeSessionHook("compaction", event))
    yield* ctx.session.hook("generate", (event) => runOpenTropeSessionHook("generate", event))
    yield* ctx.session.hook("title", (event) => runOpenTropeSessionHook("title", event))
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
