export * as OpenTropeStoryPlugin from "./story-plugin.js"

import { Message } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionRequestMessage } from "@opencode/plugin/effect/session"
import { Effect, Stream } from "effect"
import * as fs from "node:fs"
import * as path from "node:path"
import {
  ConcurrentPresetRouter,
  ScopeGate,
  ScopedPromptAssembler,
  TemplateLoader,
  createStoryStateBridge,
  createTavernCompatBridge,
  isCreativeSubagent,
  isObjectiveSubagent,
  listSubagentDefinitions,
  routeSkillIntent,
  type AllStoryModes,
  type ChatMessage,
  type PresetBindingRule,
  type SubagentDefinition,
  type TavernPresetDocument,
} from "@opentrope/story-core"
import { StoryStateStore } from "@opentrope/story-state"
import { extractSamplingParams, parsePreset } from "@opentrope/tavern-compat"
import { Agent } from "../agent.js"
import { Config } from "../config.js"
import { loadOpenTropeBuiltinSkillEntries } from "../config/plugin/skill.js"
import { Location } from "../location.js"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import { Skill } from "../skill.js"
import {
  hasStructuredMessageParts,
  normalizeStoryOrBuildMode,
  registry as OpenTropeHookRegistry,
  type BuildPresetMode,
  type CreativeTurnContext,
  type CreativeTurnDirective,
  type OpenTropeHookHandlers,
  type PromptScopeContext,
  type SamplingOverrides,
  type ScopedPromptTransform,
  type SubagentCompletedContext,
  type SubagentCompletedResult,
  type TurnExecutionMode,
} from "./hooks.js"
import { runNarrativeWriterAutoSave } from "./chapter-autosave.js"
import { loadWorkspaceRuntimeAssets } from "./service.js"
import {
  extractDefaultModelFromEntries,
  mergeOpenTropeConfig,
  resolveSlotForAgent,
  type MergedOpenTropeConfig,
  type ModelSelectionRef,
  type PresetBindingLike,
} from "./slots.js"

export const STORY_HOOK_ID = "opentrope.story" as const

// ---------------------------------------------------------------------------
// Message Conversion Helpers (OpenCode SessionRequestMessage <-> story-core ChatMessage)
// ---------------------------------------------------------------------------

function extractMessageText(message: SessionRequestMessage): string {
  try {
    return Message.text(message)
  } catch {
    if (typeof (message as { content?: unknown }).content === "string") {
      return (message as unknown as { content: string }).content
    }
    return ""
  }
}

function sessionMessagesToChatHistory(messages: readonly SessionRequestMessage[]): {
  readonly history: ChatMessage[]
  readonly latestUserPrompt: string
} {
  const converted: ChatMessage[] = []
  for (const msg of messages) {
    const text = extractMessageText(msg)
    if (!text) continue
    if (msg.role === "system" || msg.role === "user" || msg.role === "assistant") {
      converted.push({ role: msg.role, content: text })
    }
  }

  let latestUserPrompt = ""
  if (converted.length > 0 && converted[converted.length - 1]?.role === "user") {
    latestUserPrompt = converted.pop()!.content
  }
  return { history: converted, latestUserPrompt }
}

function chatMessagesToSessionPayload(assembled: readonly ChatMessage[]): {
  readonly system: string[]
  readonly messages: SessionRequestMessage[]
} {
  const system: string[] = []
  const messages: SessionRequestMessage[] = []

  let leadingSystem = true
  for (const msg of assembled) {
    if (!msg.content) continue
    if (leadingSystem && msg.role === "system") {
      system.push(msg.content)
      continue
    }
    leadingSystem = false
    if (msg.role === "system") {
      messages.push(Message.make({ role: "system", content: msg.content }))
    } else if (msg.role === "assistant") {
      messages.push(Message.make({ role: "assistant", content: msg.content }))
    } else {
      messages.push(Message.make({ role: "user", content: msg.content }))
    }
  }

  return { system, messages }
}

function detectSkillFromContext(ctx: {
  readonly activeSkills?: readonly string[]
  readonly system?: readonly string[]
  readonly messages?: readonly SessionRequestMessage[]
}): string | null {
  if (ctx.activeSkills && ctx.activeSkills.length > 0) {
    return ctx.activeSkills[ctx.activeSkills.length - 1] ?? null
  }
  const corpusParts: string[] = [...(ctx.system ?? [])]
  if (ctx.messages) {
    for (const msg of ctx.messages.slice(-4)) {
      corpusParts.push(extractMessageText(msg))
    }
  }
  const combined = corpusParts.join("\n")
  const tagMatch = /<skill_content\s+name="([a-z0-9-]+)"/i.exec(combined)
  if (tagMatch?.[1]) return tagMatch[1].toLowerCase()

  if (ctx.messages && ctx.messages.length > 0) {
    for (let i = ctx.messages.length - 1; i >= 0; i -= 1) {
      if (ctx.messages[i]?.role === "user") {
        const routed = routeSkillIntent(extractMessageText(ctx.messages[i]!))
        if (routed) return routed
        break
      }
    }
  }
  return null
}

function resolveBoundPresetDocument(
  directory: string,
  binding?: PresetBindingLike,
  fallbackDoc?: TavernPresetDocument,
): { readonly doc: TavernPresetDocument; readonly path: string } | undefined {
  if (binding?.preset) {
    const abs = path.isAbsolute(binding.preset) ? binding.preset : path.resolve(directory, binding.preset)
    if (fs.existsSync(abs)) {
      try {
        const parsed = parsePreset(fs.readFileSync(abs, "utf-8"))
        return { doc: parsed as unknown as TavernPresetDocument, path: abs }
      } catch {
        // Fall through to workspace default preset
      }
    }
  }
  if (fallbackDoc) {
    return { doc: fallbackDoc, path: binding?.preset ?? "workspace-default.preset.json" }
  }
  return undefined
}

function presetSamplingToOverrides(presetDoc: TavernPresetDocument): SamplingOverrides {
  const params = extractSamplingParams(presetDoc as unknown as Parameters<typeof extractSamplingParams>[0])
  return {
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
    ...(params.top_p !== undefined ? { topP: params.top_p } : {}),
    ...(params.top_k !== undefined ? { topK: params.top_k } : {}),
    ...(params.openai_max_tokens !== undefined ? { maxTokens: params.openai_max_tokens } : {}),
  }
}

// ---------------------------------------------------------------------------
// Live OpenTropeHookHandlers Factory (StoryCore + TavernCompat + StoryState)
// ---------------------------------------------------------------------------

export interface StoryHookFactoryOptions {
  readonly getDirectory: () => string
  readonly getConfig?: () => Promise<MergedOpenTropeConfig | undefined> | MergedOpenTropeConfig | undefined
}

/**
 * Builds the real `OpenTropeHookHandlers` registered onto `OpenTropeHookRegistry`, connecting
 * OpenCode's live `session.context` hook to `@opentrope/story-core`, `@opentrope/tavern-compat`,
 * and `@opentrope/story-state`.
 */
function extractNonHistoryInjectedSystemBlocks(
  assembled: readonly ChatMessage[],
  history: readonly ChatMessage[],
  latestUserPrompt: string,
  trailingAssistantPrefill: string | null,
): string[] {
  const remainingConversation: ChatMessage[] = [
    ...history,
    ...(latestUserPrompt.trim() ? [{ role: "user" as const, content: latestUserPrompt }] : []),
  ]
  const consumed = new Array<boolean>(remainingConversation.length).fill(false)
  const blocks: string[] = []

  for (let i = 0; i < assembled.length; i++) {
    const msg = assembled[i]!
    const trimmed = msg.content.trim()
    if (!trimmed) continue

    // Never inject trailing assistant prefill into system on tool-safe / light turns
    if (
      i === assembled.length - 1 &&
      msg.role === "assistant" &&
      trailingAssistantPrefill !== null &&
      msg.content === trailingAssistantPrefill
    ) {
      continue
    }

    const convIdx = remainingConversation.findIndex(
      (item, idx) => !consumed[idx] && item.role === msg.role && item.content === msg.content,
    )
    if (convIdx >= 0) {
      consumed[convIdx] = true
      continue
    }

    blocks.push(msg.role === "system" ? trimmed : `[${msg.role}]\n${trimmed}`)
  }

  return blocks
}

function resolveOwningModeForContext(
  ctx: {
    readonly agentID: string
    readonly mode?: AllStoryModes
    readonly rootMode?: AllStoryModes
  },
  fallbackMode: AllStoryModes,
): AllStoryModes {
  if (ctx.rootMode) return ctx.rootMode
  if (ctx.mode) return ctx.mode
  if (normalizeStoryOrBuildMode(ctx.agentID) === "build") return "build"
  return fallbackMode
}

export function createOpenTropeStoryHookHandlers(options: StoryHookFactoryOptions): OpenTropeHookHandlers {
  const scopeGate = new ScopeGate()
  const tavernCompat = createTavernCompatBridge()

  return {
    async transformScopedPrompt(ctx: PromptScopeContext): Promise<ScopedPromptTransform | undefined> {
      const directory = options.getDirectory()
      if (!directory || !fs.existsSync(directory)) return undefined
      if (ctx.directory && path.resolve(ctx.directory) !== path.resolve(directory)) return undefined

      const otCfg = await options.getConfig?.()
      const buildPreset: BuildPresetMode = ctx.buildPreset ?? otCfg?.build_preset ?? "off"
      const prelimAssets = loadWorkspaceRuntimeAssets(directory)
      const owningMode = resolveOwningModeForContext(ctx, prelimAssets.activeMode ?? "plan")
      const isKnownSubagent = isCreativeSubagent(ctx.agentID) || isObjectiveSubagent(ctx.agentID)
      const sessionKind = ctx.sessionKind ?? (isKnownSubagent ? "subagent" : "main")
      const activeSkill = detectSkillFromContext(ctx)

      const scope = scopeGate.evaluate({
        mode: owningMode,
        rootMode: ctx.rootMode ?? owningMode,
        buildPreset,
        sessionKind,
        activeSkill,
        subagentName: sessionKind === "subagent" ? ctx.agentID : undefined,
      })
      if (!scope.active) return undefined

      // Only mutate live sessions when there is actually a story workspace or an explicitly bound preset
      const isStoryProject =
        fs.existsSync(path.join(directory, "设定")) ||
        fs.existsSync(path.join(directory, "追踪", "state.db")) ||
        Boolean(ctx.presetBinding) ||
        Boolean(prelimAssets.preset)
      if (!isStoryProject) return undefined

      const runtimeAssets = loadWorkspaceRuntimeAssets(directory, {
        mode: owningMode,
        bindingOverlay: ctx.presetBinding?.overlay,
      })

      const isUtility =
        sessionKind === "utility" ||
        ctx.requestKind === "compaction" ||
        ctx.requestKind === "title" ||
        ctx.requestKind === "generate"
      const hasStructured = ctx.hasStructuredMessages ?? hasStructuredMessageParts(ctx.messages)
      const isPureCreativeAgent = ctx.agentID === "narrative-writer" || owningMode === "tavern"
      const executionMode: TurnExecutionMode =
        scope.level === "light"
          ? "light"
          : !isUtility && isPureCreativeAgent && !hasStructured
            ? "creative"
            : "tool-safe"

      const resolvedPreset = scope.applyTavernPreset
        ? resolveBoundPresetDocument(directory, ctx.presetBinding, runtimeAssets.preset)
        : undefined
      const bindings: PresetBindingRule[] = []
      const presetsMap: Record<string, TavernPresetDocument> = {}
      if (resolvedPreset) {
        presetsMap[resolvedPreset.path] = resolvedPreset.doc
        bindings.push({
          provider_id: ctx.presetBinding?.provider_id ?? "*",
          model_glob: ctx.presetBinding?.model_glob ?? "*",
          preset: resolvedPreset.path,
          priority: ctx.presetBinding?.priority ?? 100,
          enabled: true,
        })
      }

      const router = new ConcurrentPresetRouter({
        baseDir: directory,
        bindings,
        presets: presetsMap,
        ...(resolvedPreset ? { defaultPreset: resolvedPreset.path } : {}),
      })

      const dbPath = path.join(directory, "追踪", "state.db")
      const store = fs.existsSync(dbPath)
        ? new StoryStateStore({ projectRoot: directory, autoSyncFiles: false })
        : undefined

      try {
        const storyState = store ? createStoryStateBridge(store) : undefined
        const assembler = new ScopedPromptAssembler({
          scopeGate,
          presetRouter: router,
          tavernCompat,
          storyState,
        })

        const { history, latestUserPrompt } = sessionMessagesToChatHistory(ctx.messages)
        const systemInstruction =
          executionMode === "creative"
            ? ctx.system.filter((s) => s.trim().length > 0).join("\n\n")
            : ""

        const assembled = await assembler.assembleForTurn({
          mode: owningMode,
          rootMode: ctx.rootMode ?? owningMode,
          buildPreset,
          sessionKind,
          providerId: ctx.providerID,
          modelId: ctx.modelID,
          activeSkill,
          subagentName: sessionKind === "subagent" ? ctx.agentID : undefined,
          branchId: runtimeAssets.activeBranchId,
          systemInstruction,
          userPrompt: latestUserPrompt,
          chatHistory: history,
          characterCard: runtimeAssets.characterCard as unknown as Parameters<
            ScopedPromptAssembler["assembleForTurn"]
          >[0]["characterCard"],
          protagonistCard: runtimeAssets.protagonistCard as unknown as Parameters<
            ScopedPromptAssembler["assembleForTurn"]
          >[0]["protagonistCard"],
          lorebookEntries: runtimeAssets.lorebookEntries as unknown as Parameters<
            ScopedPromptAssembler["assembleForTurn"]
          >[0]["lorebookEntries"],
          styleGuideMarkdown: runtimeAssets.styleGuideMarkdown,
          overlayOverride: runtimeAssets.overlayOverride,
        })

        if (!assembled.scope.active || assembled.messages.length === 0) return undefined

        if (executionMode === "light" || executionMode === "tool-safe") {
          const appendSystem = extractNonHistoryInjectedSystemBlocks(
            assembled.messages,
            history,
            latestUserPrompt,
            assembled.trailingAssistantPrefill,
          )
          if (appendSystem.length === 0) return undefined
          return {
            applyPreset: true,
            mode: executionMode,
            appendSystem,
            activePresetBinding: ctx.presetBinding,
          }
        }

        const payload = chatMessagesToSessionPayload(assembled.messages)
        return {
          applyPreset: true,
          mode: "creative",
          system: payload.system.length > 0 ? payload.system : ctx.system,
          messages: payload.messages.length > 0 ? payload.messages : ctx.messages,
          activePresetBinding: ctx.presetBinding,
        }
      } finally {
        store?.close()
      }
    },

    async beforeCreativeGeneration(ctx: CreativeTurnContext): Promise<CreativeTurnDirective | undefined> {
      const directory = options.getDirectory()
      if (!directory || !fs.existsSync(directory)) return undefined
      if (ctx.directory && path.resolve(ctx.directory) !== path.resolve(directory)) return undefined

      const otCfg = await options.getConfig?.()
      const buildPreset: BuildPresetMode = ctx.buildPreset ?? otCfg?.build_preset ?? "off"
      const prelimAssets = loadWorkspaceRuntimeAssets(directory)
      const owningMode = resolveOwningModeForContext(ctx, prelimAssets.activeMode ?? "plan")
      const isKnownSubagent = isCreativeSubagent(ctx.agentID) || isObjectiveSubagent(ctx.agentID)
      const sessionKind = ctx.sessionKind ?? (isKnownSubagent ? "subagent" : "main")
      const scope = scopeGate.evaluate({
        mode: owningMode,
        rootMode: ctx.rootMode ?? owningMode,
        buildPreset,
        sessionKind,
        subagentName: sessionKind === "subagent" ? ctx.agentID : undefined,
      })

      if (!scope.active) return undefined

      const isUtility =
        sessionKind === "utility" ||
        ctx.requestKind === "compaction" ||
        ctx.requestKind === "title" ||
        ctx.requestKind === "generate"
      if (scope.level === "light") {
        return {
          streamToDisk: false,
          executionMode: "light",
        }
      }

      const isPureCreativeTurn =
        !isUtility &&
        (ctx.agentID === "narrative-writer" || owningMode === "tavern") &&
        !ctx.hasStructuredMessages

      if (isPureCreativeTurn) {
        const resolvedPreset = resolveBoundPresetDocument(directory, ctx.presetBinding, prelimAssets.preset)
        const samplingOverrides = resolvedPreset ? presetSamplingToOverrides(resolvedPreset.doc) : undefined
        return {
          streamToDisk: true,
          executionMode: "creative",
          unmountHostTools: true,
          ...(samplingOverrides ? { samplingOverrides } : {}),
        }
      }

      return {
        streamToDisk: false,
        executionMode: "tool-safe",
        clampToolTurnTemperature: otCfg?.stream_to_disk.clamp_tool_turn_temperature ?? 0.7,
        stripTrailingPrefill: otCfg?.stream_to_disk.strip_prefill_on_tool_turns ?? true,
      }
    },

    async onSubagentCompleted(ctx: SubagentCompletedContext): Promise<SubagentCompletedResult | undefined> {
      const directory = options.getDirectory()
      if (!directory || !fs.existsSync(directory)) return undefined
      if (path.resolve(ctx.directory) !== path.resolve(directory)) return undefined
      const otCfg = await options.getConfig?.()
      return runNarrativeWriterAutoSave(ctx, {
        otConfig: otCfg,
        tavernCompat,
      })
    },
  }
}

// ---------------------------------------------------------------------------
// 7 Native Subagents Registration Helper
// ---------------------------------------------------------------------------

function buildSubagentPermissions(def: SubagentDefinition): Array<{
  action: string
  resource: string
  effect: "allow" | "deny" | "ask"
}> {
  const rules: Array<{ action: string; resource: string; effect: "allow" | "deny" | "ask" }> = [
    { action: "question", resource: "*", effect: "deny" },
    { action: "subagent", resource: "*", effect: "deny" },
  ]

  if (def.readOnly) {
    rules.push(
      { action: "edit", resource: "*", effect: "deny" },
      { action: "write", resource: "*", effect: "deny" },
      { action: "patch", resource: "*", effect: "deny" },
      { action: "shell", resource: "*", effect: "deny" },
    )
  }

  for (const toolName of def.disallowedTools) {
    rules.push({ action: toolName, resource: "*", effect: "deny" })
  }

  for (const toolName of def.allowedTools) {
    rules.push({ action: toolName, resource: "*", effect: "allow" })
  }

  // Planning / design agents never directly mutate published chapter prose under 正文/
  if (def.name === "story-architect" || def.name === "character-designer") {
    rules.push(
      { action: "edit", resource: "正文/**", effect: "deny" },
      { action: "edit", resource: "**/正文/**", effect: "deny" },
    )
  }

  return rules
}

/**
 * Registers OpenTrope's 7 built-in writing subagents on an OpenCode `Agent.Editor`
 * with composed methodology templates, slot-resolved `providerID/modelID`, and tool permissions.
 */
export function registerOpenTropeSubagents(
  editor: Agent.Editor,
  options?: {
    readonly otConfig?: MergedOpenTropeConfig
    readonly defaultModel?: ModelSelectionRef
    readonly templateLoader?: TemplateLoader
  },
): void {
  const loader = options?.templateLoader ?? new TemplateLoader()
  const slotConfigInput = {
    ...(options?.defaultModel ? { model: options.defaultModel } : {}),
    ...(options?.otConfig ? { opentrope: { models: options.otConfig.models } } : {}),
  }

  for (const def of listSubagentDefinitions()) {
    const id = Agent.ID.make(def.name)
    let systemPrompt = def.summary
    try {
      systemPrompt = loader.loadSubagentTemplate(def.name).content
    } catch {
      // Keep summary fallback if templates are absent in an isolated fixture
    }
    const resolvedSlot = resolveSlotForAgent(slotConfigInput, def.name)
    const permissions = buildSubagentPermissions(def)

    editor.update(id, (item) => {
      item.name = Agent.Name.make(def.displayName)
      item.description = def.summary
      item.mode = "subagent"
      item.system = systemPrompt
      item.steps = def.maxTurns
      item.permissions.push(...permissions)
      if (resolvedSlot) {
        item.model = {
          providerID: Provider.ID.make(resolvedSlot.selection.providerID),
          id: Model.ID.make(resolvedSlot.selection.model),
          ...(resolvedSlot.selection.variant !== undefined
            ? { variant: Model.VariantID.make(resolvedSlot.selection.variant) }
            : {}),
        }
      }
    })
  }
}

export const Plugin = define({
  id: STORY_HOOK_ID,
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const location = yield* Location.Service
    const skills = yield* Skill.Service
    const templateLoader = new TemplateLoader()

    const latestConfigState: { otConfig: MergedOpenTropeConfig; defaultModel?: ModelSelectionRef } = {
      otConfig: mergeOpenTropeConfig([]),
    }

    const refreshConfig = Effect.fn("OpenTropeStoryPlugin.refreshConfig")(function* () {
      const entries = yield* config.entries()
      latestConfigState.otConfig = mergeOpenTropeConfig(entries)
      latestConfigState.defaultModel = extractDefaultModelFromEntries(entries)
    })

    yield* refreshConfig()

    // 1. Register real runtime hooks onto OpenTropeHookRegistry (cleaned up automatically when scope closes)
    const hookId = `${STORY_HOOK_ID}:${location.directory}`
    const unregisterHooks = OpenTropeHookRegistry.register(
      hookId,
      createOpenTropeStoryHookHandlers({
        getDirectory: () => location.directory,
        getConfig: () => latestConfigState.otConfig,
      }),
    )
    yield* Effect.addFinalizer(() => Effect.sync(unregisterHooks))

    // 2. Register all 7 built-in writing subagents with 3-tier slot resolution & reload on config changes
    yield* ctx.agent.transform((editor) => {
      registerOpenTropeSubagents(editor, {
        otConfig: latestConfigState.otConfig,
        defaultModel: latestConfigState.defaultModel,
        templateLoader,
      })
    })

    yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
      Stream.runForEach(() => refreshConfig().pipe(Effect.andThen(ctx.agent.reload()))),
      Effect.forkScoped({ startImmediately: true }),
    )

    // 3. Register all 14 built-in oh-story + OpenTrope overlay skills natively into Skill.Service
    const builtinSkills = loadOpenTropeBuiltinSkillEntries()
    yield* skills.transform((editor) => {
      for (const entry of builtinSkills) {
        editor.add(entry.info, entry.files)
      }
    })
  }),
})
