export * as OpenTropeStoryPlugin from "./story-plugin.js"

import { Message } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionRequestMessage } from "@opencode/plugin/effect/session"
import { Npm } from "@opencode/util/npm"
import { Effect, Option, Stream } from "effect"
import fs from "node:fs"
import path from "node:path"
import {
  ConcurrentPresetRouter,
  ScopeGate,
  ScopedPromptAssembler,
  StackedProseCleaner,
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
  type PresetRegexScript,
  type SubagentDefinition,
  type TavernPresetDocument,
} from "@opentrope/story-core"
import {
  MAIN_BRANCH_ID,
  StoryStateStore,
  extractInlinePatches,
  tryApplyJsonPatch,
  type JsonObject,
} from "@opentrope/story-state"
import { extractSamplingParams, parsePreset } from "@opentrope/tavern-compat"
import { Agent } from "../agent.js"
import { Config } from "../config.js"
import { loadOpenTropeBuiltinSkillEntries } from "../config/plugin/skill.js"
import { Generate } from "../generate.js"
import { Integration } from "../integration.js"
import { Location } from "../location.js"
import { ModelResolver } from "../model-resolver.js"
import { Model } from "../model.js"
import { Permission } from "../permission.js"
import { Provider } from "../provider.js"
import { Skill } from "../skill.js"
import {
  OpenTropeHooks,
  hasStructuredMessageParts,
  normalizeStoryOrBuildMode,
  type BuildPresetMode,
  type CreativeTurnContext,
  type CreativeTurnDirective,
  type OpenTropeHookHandlers,
  type PromptScopeContext,
  type SamplingOverrides,
  type ScopedPromptTransform,
  type SubagentCompletedContext,
  type SubagentCompletedResult,
  type TurnCompletedContext,
  type TurnCompletedResult,
  type TurnExecutionMode,
} from "./hooks.js"
import { runNarrativeWriterAutoSave } from "./chapter-autosave.js"
import { createOpenCodeLlmAdapter, formatModelKey } from "./llm-adapter.js"
import {
  getOpenTropeServiceLlmHooks,
  loadWorkspaceRuntimeAssets,
  openTropeEventHub,
  readEffectiveSettlementMode,
  scheduleBackgroundLogisticsSettlement,
  setOpenTropeServiceLlmHooks,
  type OpenTropeServiceLlmHooks,
} from "./service.js"
import {
  extractDefaultModelFromEntries,
  matchPresetBinding,
  mergeOpenTropeConfig,
  resolveModelSlot,
  resolveSlotForAgent,
  type MergedOpenTropeConfig,
  type ModelSelectionRef,
  type ModelSlotName,
  type OpenTropeSlotConfigInput,
  type PresetBindingLike,
} from "./slots.js"
import { registerOpenTropeWritingTools } from "./writing-tools.js"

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

function applyRegexOverrides(
  scripts: readonly PresetRegexScript[],
  overrides?: Readonly<Record<string, boolean>>,
): PresetRegexScript[] {
  if (!overrides || Object.keys(overrides).length === 0) {
    return scripts.map((script) => ({ ...script }))
  }
  return scripts.map((script, idx) => {
    const key = script.id || script.scriptName || `regex_${idx}`
    if (!Object.hasOwn(overrides, key)) return { ...script }
    return { ...script, disabled: !overrides[key] }
  })
}

function loadActiveBranchFloorHistory(
  store: StoryStateStore,
  requestedBranchId: string,
  latestUserPrompt: string,
): {
  readonly branchId: string
  readonly messages: ChatMessage[]
  readonly authoritative: boolean
} {
  const branch =
    store.getBranch(requestedBranchId) ??
    store.getBranchByName(requestedBranchId) ??
    store.resolveBranch(MAIN_BRANCH_ID)

  const timeline = store
    .getBranchTimeline(branch.id, { includeInheritedAncestors: true })
    .filter((node) => node.kind === "floor")

  const messages: ChatMessage[] = []
  for (const node of timeline) {
    const activeSwipe = node.swipes[node.activeSwipeIndex] ?? node.swipes[0]
    const content = activeSwipe?.content ?? ""
    if (!content.trim()) continue
    const role: ChatMessage["role"] =
      node.role === "user" ? "user" : node.role === "system" ? "system" : "assistant"
    const speaker =
      typeof node.metadata?.speaker === "string" && node.metadata.speaker.trim()
        ? node.metadata.speaker.trim()
        : node.title?.trim() || undefined
    messages.push({
      role,
      content,
      ...(speaker ? { name: speaker } : {}),
    })
  }

  // Avoid duplicating the trailing user prompt if the branch already ends with that exact user floor
  if (
    latestUserPrompt.trim() &&
    messages.length > 0 &&
    messages[messages.length - 1]!.role === "user" &&
    messages[messages.length - 1]!.content.trim() === latestUserPrompt.trim()
  ) {
    messages.pop()
  }

  const branchHasEverRecordedFloors = store
    .listAllSnapshotsOnBranch(branch.id)
    .some((node) => node.kind === "floor")

  return {
    branchId: branch.id,
    messages,
    authoritative: messages.length > 0 || branch.id !== MAIN_BRANCH_ID || branchHasEverRecordedFloors,
  }
}

export function createOpenTropeStoryHookHandlers(options: StoryHookFactoryOptions): OpenTropeHookHandlers {
  const scopeGate = new ScopeGate()
  const tavernCompat = createTavernCompatBridge()
  const proseCleaner = new StackedProseCleaner()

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
        const storyState = store
          ? createStoryStateBridge(store, {
              projectRoot: directory,
              writingStyle: runtimeAssets.styleGuideMarkdown,
            })
          : undefined
        const assembler = new ScopedPromptAssembler({
          scopeGate,
          presetRouter: router,
          tavernCompat,
          storyState,
        })

        const { history: sessionHistory, latestUserPrompt } = sessionMessagesToChatHistory(ctx.messages)
        let activeBranchId = runtimeAssets.activeBranchId
        let effectiveHistory = sessionHistory
        if (owningMode === "tavern" && store) {
          const branchHistory = loadActiveBranchFloorHistory(store, runtimeAssets.activeBranchId, latestUserPrompt)
          activeBranchId = branchHistory.branchId
          if (branchHistory.authoritative) {
            effectiveHistory = branchHistory.messages
          }
        }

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
          branchId: activeBranchId,
          projectRoot: directory,
          systemInstruction,
          userPrompt: latestUserPrompt,
          chatHistory: effectiveHistory,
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
            effectiveHistory,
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

    async onTurnCompleted(ctx: TurnCompletedContext): Promise<TurnCompletedResult | undefined> {
      const directory = options.getDirectory()
      if (!directory || !fs.existsSync(directory)) return undefined
      if (path.resolve(ctx.directory) !== path.resolve(directory)) return undefined
      if (ctx.sessionKind === "subagent" || ctx.sessionKind === "utility") return undefined
      if (!ctx.rawAssistantOutput.trim()) return undefined

      const otCfg = await options.getConfig?.()
      const prelimAssets = loadWorkspaceRuntimeAssets(directory)
      const owningMode = resolveOwningModeForContext(ctx, prelimAssets.activeMode ?? "plan")
      if (owningMode !== "tavern") return undefined

      const isStoryProject =
        fs.existsSync(path.join(directory, "设定")) ||
        fs.existsSync(path.join(directory, "追踪", "state.db")) ||
        Boolean(prelimAssets.preset) ||
        fs.existsSync(path.join(directory, "opentrope.json")) ||
        fs.existsSync(path.join(directory, "opentrope.jsonc"))
      if (!isStoryProject) return undefined

      const binding =
        ctx.providerID && ctx.modelID
          ? matchPresetBinding(otCfg?.preset_bindings, ctx.providerID, ctx.modelID)
          : undefined
      const runtimeAssets = loadWorkspaceRuntimeAssets(directory, {
        mode: "tavern",
        bindingOverlay: binding?.overlay,
      })
      const resolvedPreset = resolveBoundPresetDocument(directory, binding, runtimeAssets.preset)
      const presetRegexScripts = applyRegexOverrides(
        resolvedPreset?.doc.extensions?.regex_scripts ?? [],
        runtimeAssets.overlayOverride?.regexOverrides,
      )
      const cardRegexScripts: PresetRegexScript[] =
        (runtimeAssets.characterCard?.data.extensions?.regex_scripts as PresetRegexScript[] | undefined) ?? []

      const cleaning = proseCleaner.clean(ctx.rawAssistantOutput, {
        mode: "tavern",
        presetRegexScripts,
        cardRegexScripts,
        stripThinking: true,
        stripInlineVariableTags: true,
        stripLegacyStatusBlocks: true,
        stripFrontendHtml: true,
        normalizeParagraphBreaks: true,
        tavernCompat,
      })
      const cleanedOutput = cleaning.cleanedProse.trim() || ctx.rawAssistantOutput.trim()
      const settlementMode = otCfg?.settlement ?? readEffectiveSettlementMode(directory)

      const userSpeaker = runtimeAssets.protagonistCard?.data.name ?? "主角"
      const assistantSpeaker = runtimeAssets.characterCard?.data.name ?? "旁白"

      const store = new StoryStateStore({ projectRoot: directory, autoSyncFiles: true })
      let branchId = MAIN_BRANCH_ID
      let userFloorNodeId: string | undefined
      let assistantFloorNodeId: string
      let settlementTrack: TurnCompletedResult["settlementTrack"] = settlementMode === "off" ? "off" : "noop"
      let appliedPatches = 0

      try {
        const branch =
          store.getBranch(runtimeAssets.activeBranchId) ??
          store.getBranchByName(runtimeAssets.activeBranchId) ??
          store.resolveBranch(MAIN_BRANCH_ID)
        branchId = branch.id

        const trimmedUserInput = ctx.userInput.trim()
        if (trimmedUserInput) {
          const currentHead = store.getBranchHead(branch.id)
          const headSwipe = currentHead.swipes[currentHead.activeSwipeIndex] ?? currentHead.swipes[0]
          const isDuplicateUserFloor =
            currentHead.kind === "floor" &&
            currentHead.role === "user" &&
            (headSwipe?.content.trim() ?? "") === trimmedUserInput
          if (!isDuplicateUserFloor) {
            const userNode = store.appendFloor(branch.id, {
              role: "user",
              content: trimmedUserInput,
              title: userSpeaker,
              metadata: {
                speaker: userSpeaker,
                sessionID: ctx.sessionID,
                source: "live-tavern",
              },
            })
            userFloorNodeId = userNode.id
          }
        }

        const headBeforeAssistant = store.getBranchHead(branch.id)
        let inlineVariables: JsonObject | undefined
        if (settlementMode !== "off") {
          const extracted = extractInlinePatches(ctx.rawAssistantOutput, {
            currentTree: headBeforeAssistant.variables,
            stripLegacyStatusBlocks: true,
          })
          if (extracted.patches.length > 0) {
            const attempt = tryApplyJsonPatch(headBeforeAssistant.variables, extracted.patches)
            if (attempt.ok) {
              inlineVariables = attempt.document
              settlementTrack = "inline"
              appliedPatches = extracted.patches.length
            }
          }
        }

        const assistantNode = store.appendFloor(branch.id, {
          role: "assistant",
          content: cleanedOutput,
          rawOutput: ctx.rawAssistantOutput,
          title: assistantSpeaker,
          ...(inlineVariables ? { variables: inlineVariables } : {}),
          metadata: {
            speaker: assistantSpeaker,
            sessionID: ctx.sessionID,
            ...(ctx.assistantMessageID ? { assistantMessageID: ctx.assistantMessageID } : {}),
            rawOutput: ctx.rawAssistantOutput,
            appliedRegexCount: cleaning.appliedRegexCount,
            source: "live-tavern",
            ...(settlementTrack === "inline" ? { settlementTrack: "inline" } : {}),
          },
        })
        assistantFloorNodeId = assistantNode.id
        store.syncDerivedViews()
      } finally {
        store.close()
      }

      openTropeEventHub.emit({
        type: "opentrope.branch.updated",
        dir: directory,
        branchId,
        snapshotId: assistantFloorNodeId,
        reason: "tavern-turn",
      })
      openTropeEventHub.emit({
        type: "opentrope.state.updated",
        dir: directory,
        branchId,
        snapshotId: assistantFloorNodeId,
        reason: settlementTrack === "inline" ? "inline-settlement" : "tavern-turn",
        payload: {
          appliedPatches,
          settlementTrack,
        },
      })

      if (settlementMode === "auto" && settlementTrack !== "inline") {
        const scheduled = scheduleBackgroundLogisticsSettlement({
          dir: directory,
          mode: "tavern",
          branchId,
          snapshotId: assistantFloorNodeId,
          rawText: ctx.rawAssistantOutput,
          cleanedText: cleanedOutput,
          sceneTitle: assistantSpeaker,
        })
        if (scheduled) settlementTrack = "logistics"
      }

      return {
        handled: true,
        branchId,
        cleanedOutput,
        ...(userFloorNodeId ? { userFloorNodeId } : {}),
        assistantFloorNodeId,
        settlementTrack,
        appliedPatches,
        summaryUpdated: false,
      }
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

function buildLiveServiceLlmHooks(deps: {
  readonly getSlotInput: () => OpenTropeSlotConfigInput
  readonly generate?: Generate.Interface
  readonly modelResolver?: ModelResolver.Interface
  readonly providers?: Provider.Interface
  readonly models?: Model.Interface
  readonly integrations?: Integration.Interface
  readonly npm?: Npm.Interface
}): { readonly hooks: OpenTropeServiceLlmHooks; readonly dispose: () => Promise<void> } {
  const resolveSlotSelection = (slot: ModelSlotName) => resolveModelSlot(deps.getSlotInput(), slot)

  const resolveSlotModel = (slot: ModelSlotName): string | undefined => {
    const resolved = resolveSlotSelection(slot)
    if (!resolved) return undefined
    return formatModelKey(resolved.selection.providerID, resolved.selection.model)
  }

  const adapter = createOpenCodeLlmAdapter({
    resolveLanguageModel: async (providerID, modelID) => {
      const pID = Provider.ID.make(providerID)
      const mID = Model.ID.make(modelID)
      if (deps.modelResolver) {
        const resolved = await Effect.runPromise(
          deps.modelResolver.resolve({ providerID: pID, id: mID }).pipe(Effect.orElseSucceed(() => undefined)),
        )
        if (resolved) return resolved.model
      }
      const catalogModel = deps.models
        ? await Effect.runPromise(deps.models.get(pID, mID).pipe(Effect.orElseSucceed(() => undefined)))
        : undefined
      const provider = deps.providers
        ? await Effect.runPromise(deps.providers.get(pID).pipe(Effect.orElseSucceed(() => undefined)))
        : undefined
      const runtimeModel: Model.RuntimeInfo | undefined = catalogModel
        ? catalogModel
        : provider
          ? {
              ...Model.Info.default(pID, mID),
              ...(provider.package !== undefined ? { package: provider.package } : {}),
              ...(provider.settings !== undefined ? { settings: provider.settings } : {}),
              ...(provider.headers !== undefined ? { headers: provider.headers } : {}),
              ...(provider.body !== undefined ? { body: provider.body } : {}),
            }
          : undefined
      if (!runtimeModel) return undefined
      const integrationID = provider?.integrationID ?? Integration.ID.make(providerID)
      const connection = deps.integrations
        ? await Effect.runPromise(
            deps.integrations.connection.active(integrationID).pipe(Effect.orElseSucceed(() => undefined)),
          )
        : undefined
      const credential =
        deps.integrations && connection
          ? await Effect.runPromise(
              deps.integrations.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined)),
            )
          : undefined
      const loadPackage = deps.npm ? (specifier: string) => Provider.loadPackage(specifier, deps.npm!) : undefined
      return Effect.runPromise(
        ModelResolver.fromCatalogModel(runtimeModel, credential, loadPackage ? { loadPackage } : undefined).pipe(
          Effect.orElseSucceed(() => undefined),
        ),
      )
    },
  })

  const completeOnSlot = async (slot: ModelSlotName, systemPrompt: string, prompt: string): Promise<string> => {
    const resolved = resolveSlotSelection(slot)
    if (!resolved) {
      throw new Error(`No model configured for OpenTrope slot "${slot}"`)
    }
    if (deps.generate) {
      const ref: Model.Ref = {
        providerID: Provider.ID.make(resolved.selection.providerID),
        id: Model.ID.make(resolved.selection.model),
        ...(resolved.selection.variant !== undefined
          ? { variant: Model.VariantID.make(resolved.selection.variant) }
          : {}),
      }
      const combinedPrompt = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt
      return Effect.runPromise(deps.generate.text({ prompt: combinedPrompt, model: ref }))
    }
    return adapter.complete({
      providerId: resolved.selection.providerID,
      modelId: resolved.selection.model,
      messages: [
        ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
        { role: "user" as const, content: prompt },
      ],
      sampling: {
        temperature: slot === "logistics" ? 0.2 : slot === "planner" ? 0.45 : 0.8,
        max_tokens: slot === "logistics" ? 2048 : 4096,
      },
      hostTools: [],
    })
  }

  const hooks: OpenTropeServiceLlmHooks = {
    llmStream: adapter,
    resolveSlotModel,
    distillWithLlm: (prompt) =>
      completeOnSlot(
        "planner",
        "You are OpenTrope's Story Architect. Distill roleplay transcripts into crisp, structured Chinese web-novel chapter outlines in Markdown.",
        prompt,
      ),
    polishWithLlm: (prompt) =>
      completeOnSlot(
        "main",
        "You are OpenTrope's Narrative Writer. Polish theatrical roleplay transcripts into publication-ready literary web-novel prose with consistent POV and zero chat/UI artifacts.",
        prompt,
      ),
    recastWithLlm: (prompt) =>
      completeOnSlot(
        "main",
        "You are OpenTrope's Narrative Writer. Recast SillyTavern roleplay logs into cohesive, publication-ready web-novel chapters with consistent POV, starting with a `# 第N章 标题` heading.",
        prompt,
      ),
    chapterExtractWithLlm: (prompt, systemPrompt) =>
      completeOnSlot(
        "logistics",
        systemPrompt ??
          "You are OpenTrope's chapter-extractor subagent. Return valid JSON matching the requested schema without extra commentary.",
        prompt,
      ),
    logisticsComplete: (prompt) =>
      completeOnSlot(
        "logistics",
        "You are OpenTrope's Logistics State Settlement engine. Return valid JSON matching the requested schema without extra prose or markdown commentary.",
        prompt,
      ),
  }

  return { hooks, dispose: () => adapter.dispose() }
}

export const Plugin = define({
  id: STORY_HOOK_ID,
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const location = yield* Location.Service
    const skills = yield* Skill.Service
    const generate = Option.getOrUndefined(yield* Effect.serviceOption(Generate.Service))
    const modelResolver = Option.getOrUndefined(yield* Effect.serviceOption(ModelResolver.Service))
    const providers = Option.getOrUndefined(yield* Effect.serviceOption(Provider.Service))
    const models = Option.getOrUndefined(yield* Effect.serviceOption(Model.Service))
    const integrations = Option.getOrUndefined(yield* Effect.serviceOption(Integration.Service))
    const npm = Option.getOrUndefined(yield* Effect.serviceOption(Npm.Service))
    const permission = Option.getOrUndefined(yield* Effect.serviceOption(Permission.Service))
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

    // 1. Register real runtime hooks onto OpenTropeHooks.registry (cleaned up automatically when scope closes)
    const hookId = `${STORY_HOOK_ID}:${location.directory}`
    const unregisterHooks = OpenTropeHooks.registry.register(
      hookId,
      createOpenTropeStoryHookHandlers({
        getDirectory: () => location.directory,
        getConfig: () => latestConfigState.otConfig,
      }),
    )
    yield* Effect.addFinalizer(() => Effect.sync(unregisterHooks))

    // 2. Wire live slot-backed LLM hooks for distill (planner), polish/recast (main), and Track B settlement (logistics)
    if (generate || modelResolver || models || providers) {
      const liveHooks = buildLiveServiceLlmHooks({
        getSlotInput: () => ({
          ...(latestConfigState.defaultModel ? { model: latestConfigState.defaultModel } : {}),
          opentrope: { models: latestConfigState.otConfig.models },
        }),
        generate,
        modelResolver,
        providers,
        models,
        integrations,
        npm,
      })
      setOpenTropeServiceLlmHooks(liveHooks.hooks)
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          if (getOpenTropeServiceLlmHooks().resolveSlotModel === liveHooks.hooks.resolveSlotModel) {
            setOpenTropeServiceLlmHooks({})
          }
          await liveHooks.dispose()
        }),
      )
    }

    // 3. Register all 7 built-in writing subagents with 3-tier slot resolution & reload on config changes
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

    // 4. Register all 14 built-in oh-story + OpenTrope overlay skills natively into Skill.Service
    const builtinSkills = loadOpenTropeBuiltinSkillEntries()
    yield* skills.transform((editor) => {
      for (const entry of builtinSkills) {
        editor.add(entry.info, entry.files)
      }
    })

    // 5. Register OpenTrope's 4 native deterministic writing & book-analysis tools
    if (ctx.tool) {
      yield* ctx.tool
        .transform((editor) => {
          registerOpenTropeWritingTools(editor, {
            getDirectory: () => location.directory,
            permission,
          })
        })
        .pipe(Effect.orDie)
    }
  }),
})
