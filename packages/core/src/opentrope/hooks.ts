export * as OpenTropeHooks from "./hooks.js"

import type { SessionContext, SessionRequestMessage } from "@opencode/plugin/effect/session"
import { SystemPart } from "@opencode/ai/effect"
import type { ConfigOpenTrope } from "@opencode/schema/config/opentrope"
import type { Schema } from "effect"
import type { PresetBindingLike, PrimaryMode, StreamToDiskConfig } from "./slots.js"

export type AllStoryModes = PrimaryMode | "build"
export type BuildPresetMode = ConfigOpenTrope.BuildPresetMode
export type TurnExecutionMode = "none" | "light" | "tool-safe" | "creative"
export type TurnSessionKind = "main" | "subagent" | "utility"
export type TurnRequestKind = "primary" | "compaction" | "title" | "generate"

export const OPENTROPE_SESSION_METADATA_KEY = "opentrope" as const

export interface OpenTropeSessionMetadata {
  readonly rootMode?: AllStoryModes
  readonly rootAgent?: string
  readonly parentAgent?: string
  readonly activeSkills: readonly string[]
}

export const HOST_FILE_MUTATION_TOOLS: ReadonlySet<string> = new Set(["write", "edit", "patch"])

export interface PrimaryModeSpec {
  readonly id: PrimaryMode
  readonly name: string
  readonly description: string
  readonly readOnlyGlobs: readonly string[]
  readonly writableGlobs: readonly string[]
  readonly supportsStreamToDisk: boolean
  readonly usesCowBranch: boolean
}

export const PRIMARY_MODE_SPECS: Readonly<Record<PrimaryMode, PrimaryModeSpec>> = {
  plan: {
    id: "plan",
    name: "Plan",
    description: "Story planning & outlining mode: edits 设定/ and 大纲/, enforces physical read-only protection on 正文/.",
    readOnlyGlobs: ["正文/**", "**/正文/**"],
    writableGlobs: ["设定/**", "大纲/**", ".opentrope/**"],
    supportsStreamToDisk: false,
    usesCowBranch: false,
  },
  write: {
    id: "write",
    name: "Write",
    description: "Long-form prose authoring mode: chapter drafting, revision, review & deslop on the main timeline with Stream-to-Disk.",
    readOnlyGlobs: [],
    writableGlobs: ["**/*"],
    supportsStreamToDisk: true,
    usesCowBranch: false,
  },
  tavern: {
    id: "tavern",
    name: "Tavern",
    description: "Interactive theater / RP rehearsal mode on Copy-on-Write branch forks without polluting main prose.",
    readOnlyGlobs: ["正文/**", "**/正文/**"],
    writableGlobs: ["追踪/branches/**", ".opentrope/**"],
    supportsStreamToDisk: true,
    usesCowBranch: true,
  },
}

export function resolvePrimaryMode(mode: string | undefined): PrimaryModeSpec | undefined {
  if (!mode) return undefined
  const key = mode.trim().toLowerCase() as PrimaryMode
  return Object.hasOwn(PRIMARY_MODE_SPECS, key) ? PRIMARY_MODE_SPECS[key] : undefined
}

export function normalizeStoryOrBuildMode(mode: string | undefined): AllStoryModes | undefined {
  if (!mode) return undefined
  const key = mode.trim().toLowerCase()
  if (key === "plan" || key === "write" || key === "tavern" || key === "build") return key
  return undefined
}

export function readOpenTropeSessionMetadata(
  session: { readonly metadata?: Readonly<Record<string, unknown>> } | undefined,
): OpenTropeSessionMetadata | undefined {
  const raw = session?.metadata?.[OPENTROPE_SESSION_METADATA_KEY]
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const rootMode = typeof obj.rootMode === "string" ? normalizeStoryOrBuildMode(obj.rootMode) : undefined
  const rootAgent = typeof obj.rootAgent === "string" && obj.rootAgent.trim() ? obj.rootAgent : undefined
  const parentAgent = typeof obj.parentAgent === "string" && obj.parentAgent.trim() ? obj.parentAgent : undefined
  const activeSkills = Array.isArray(obj.activeSkills)
    ? Array.from(new Set(obj.activeSkills.filter((item): item is string => typeof item === "string" && item.trim().length > 0)))
    : []
  return {
    ...(rootMode ? { rootMode } : {}),
    ...(rootAgent ? { rootAgent } : {}),
    ...(parentAgent ? { parentAgent } : {}),
    activeSkills,
  }
}

export function inheritOpenTropeSessionMetadata(
  parent: {
    readonly agent?: string
    readonly metadata?: Readonly<Record<string, Schema.Json>>
  },
  extraActiveSkills?: readonly string[],
): Record<string, Schema.Json> {
  const existing = readOpenTropeSessionMetadata(parent)
  const parentAgentStr = parent.agent ? String(parent.agent).trim() : undefined
  const rootMode = existing?.rootMode ?? normalizeStoryOrBuildMode(parentAgentStr)
  const rootAgent = existing?.rootAgent ?? (parentAgentStr || undefined)
  const mergedSkills = Array.from(
    new Set(
      [...(existing?.activeSkills ?? []), ...(extraActiveSkills ?? [])]
        .map((skill) => skill.trim())
        .filter((skill) => skill.length > 0),
    ),
  )

  return {
    ...(parent.metadata ?? {}),
    [OPENTROPE_SESSION_METADATA_KEY]: {
      ...(rootMode ? { rootMode } : {}),
      ...(rootAgent ? { rootAgent } : {}),
      ...(parentAgentStr ? { parentAgent: parentAgentStr } : {}),
      activeSkills: mergedSkills,
    },
  }
}

export function hasStructuredMessageParts(messages: readonly SessionRequestMessage[]): boolean {
  for (const msg of messages) {
    if (msg.role === "tool") return true
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part && typeof part === "object" && "type" in part && part.type !== "text") {
          return true
        }
      }
    }
  }
  return false
}

export interface CreativeTurnContext {
  readonly sessionID: string
  readonly agentID: string
  readonly directory?: string
  readonly mode?: AllStoryModes
  readonly rootMode?: AllStoryModes
  readonly buildPreset?: BuildPresetMode
  readonly sessionKind?: TurnSessionKind
  readonly requestKind?: TurnRequestKind
  readonly providerID: string
  readonly modelID: string
  readonly activeSkills?: readonly string[]
  readonly presetBinding?: PresetBindingLike
  readonly hasHostTools: boolean
  readonly hasStructuredMessages?: boolean
}

export interface SamplingOverrides {
  readonly temperature?: number
  readonly topP?: number
  readonly topK?: number
  readonly maxTokens?: number
}

export interface CreativeTurnDirective {
  /** True for pure creative streaming turns (narrative-writer / tavern), false for tool-calling turns. */
  readonly streamToDisk: boolean
  /** Execution strategy selected for the turn (`none` | `light` | `tool-safe` | `creative`). */
  readonly executionMode?: TurnExecutionMode
  /** When streamToDisk is true, unmount host write/edit/patch tools (default true). */
  readonly unmountHostTools?: boolean
  /** Optional extra host tool names to remove during creative streaming. */
  readonly unmountToolNames?: readonly string[]
  /** Optional replacement system prompt parts built by story-core + tavern-compat. */
  readonly system?: readonly string[]
  /** Optional lossless appended system blocks (used in light / tool-safe modes without rewriting existing system or messages). */
  readonly appendSystem?: readonly string[]
  /** Optional replacement conversation messages (including multi-role interleaving / assistant prefill). */
  readonly messages?: readonly SessionRequestMessage[]
  /** Sampling parameters sourced from the bound preset. */
  readonly samplingOverrides?: SamplingOverrides
  /** For tool-calling turns: override temperature ceiling and prefill stripping. */
  readonly clampToolTurnTemperature?: number
  readonly stripTrailingPrefill?: boolean
}

export interface PromptScopeContext {
  readonly sessionID: string
  readonly agentID: string
  readonly directory?: string
  readonly mode?: AllStoryModes
  readonly rootMode?: AllStoryModes
  readonly buildPreset?: BuildPresetMode
  readonly sessionKind?: TurnSessionKind
  readonly requestKind?: TurnRequestKind
  readonly providerID: string
  readonly modelID: string
  readonly activeSkills: readonly string[]
  readonly presetBinding?: PresetBindingLike
  readonly hasHostTools?: boolean
  readonly hasStructuredMessages?: boolean
  readonly system: readonly string[]
  readonly messages: readonly SessionRequestMessage[]
}

export interface ScopedPromptTransform {
  readonly applyPreset: boolean
  readonly mode?: TurnExecutionMode
  readonly appendSystem?: readonly string[]
  readonly system?: readonly string[]
  readonly messages?: readonly SessionRequestMessage[]
  readonly activePresetBinding?: PresetBindingLike
}

export interface SubagentCompletedContext {
  readonly childSessionID: string
  readonly parentSessionID: string
  readonly agentID: string
  readonly directory: string
  readonly providerID?: string
  readonly modelID?: string
  readonly status: "completed" | "error" | "cancelled"
  readonly output: string
}

export interface SubagentCompletedResult {
  readonly handled: boolean
  readonly saved?: boolean
  readonly appendReport?: string
  readonly outputPath?: string
  readonly relativePath?: string
  readonly relativeBackupPath?: string
  readonly charCount?: number
  readonly snapshotId?: string
}

export interface TurnCompletedContext {
  readonly sessionID: string
  readonly assistantMessageID?: string
  readonly agentID: string
  readonly directory: string
  readonly mode?: AllStoryModes
  readonly rootMode?: AllStoryModes
  readonly providerID?: string
  readonly modelID?: string
  readonly userInput: string
  readonly rawAssistantOutput: string
  readonly sessionKind?: TurnSessionKind
}

export interface TurnCompletedResult {
  readonly handled: boolean
  readonly branchId?: string
  readonly cleanedOutput?: string
  readonly userFloorNodeId?: string
  readonly assistantFloorNodeId?: string
  readonly settlementTrack?: "inline" | "logistics" | "off" | "noop"
  readonly appliedPatches?: number
  readonly summaryUpdated?: boolean
}

export interface OpenTropeHookHandlers {
  readonly beforeCreativeGeneration?: (
    ctx: CreativeTurnContext,
  ) => CreativeTurnDirective | undefined | Promise<CreativeTurnDirective | undefined>
  readonly transformScopedPrompt?: (
    ctx: PromptScopeContext,
  ) => ScopedPromptTransform | undefined | Promise<ScopedPromptTransform | undefined>
  readonly onSubagentCompleted?: (
    ctx: SubagentCompletedContext,
  ) => SubagentCompletedResult | undefined | Promise<SubagentCompletedResult | undefined>
  readonly onTurnCompleted?: (
    ctx: TurnCompletedContext,
  ) => TurnCompletedResult | undefined | Promise<TurnCompletedResult | undefined>
}

export interface OpenTropeHookBus {
  readonly register: (id: string, handlers: OpenTropeHookHandlers) => () => void
  readonly clear: () => void
  readonly list: () => readonly string[]
  readonly runBeforeCreativeGeneration: (ctx: CreativeTurnContext) => Promise<CreativeTurnDirective | undefined>
  readonly runTransformScopedPrompt: (ctx: PromptScopeContext) => Promise<ScopedPromptTransform | undefined>
  readonly runOnSubagentCompleted: (ctx: SubagentCompletedContext) => Promise<SubagentCompletedResult | undefined>
  readonly runOnTurnCompleted: (ctx: TurnCompletedContext) => Promise<TurnCompletedResult | undefined>
}

export function createOpenTropeHookBus(): OpenTropeHookBus {
  const registered = new Map<string, OpenTropeHookHandlers>()

  return {
    register(id, handlers) {
      registered.set(id, handlers)
      return () => {
        if (registered.get(id) === handlers) registered.delete(id)
      }
    },
    clear() {
      registered.clear()
    },
    list() {
      return Array.from(registered.keys())
    },
    async runBeforeCreativeGeneration(ctx) {
      let merged: CreativeTurnDirective | undefined
      for (const handlers of registered.values()) {
        if (!handlers.beforeCreativeGeneration) continue
        const result = await handlers.beforeCreativeGeneration(ctx)
        if (result) merged = { ...merged, ...result }
      }
      return merged
    },
    async runTransformScopedPrompt(ctx) {
      let currentSystem = ctx.system
      let currentMessages = ctx.messages
      let activeBinding = ctx.presetBinding
      let executionMode: TurnExecutionMode | undefined
      const appendedSystem: string[] = []
      let applied = false

      for (const handlers of registered.values()) {
        if (!handlers.transformScopedPrompt) continue
        const result = await handlers.transformScopedPrompt({
          ...ctx,
          system: currentSystem,
          messages: currentMessages,
          presetBinding: activeBinding,
        })
        if (!result) continue
        if (result.applyPreset) applied = true
        if (result.mode) executionMode = result.mode
        if (result.appendSystem && result.appendSystem.length > 0) {
          const filtered = result.appendSystem.filter((text) => text.length > 0)
          appendedSystem.push(...filtered)
          currentSystem = [...currentSystem, ...filtered]
        }
        if (result.system) currentSystem = result.system
        if (result.messages) currentMessages = result.messages
        if (result.activePresetBinding) activeBinding = result.activePresetBinding
      }

      if (!applied && currentSystem === ctx.system && currentMessages === ctx.messages) return undefined
      return {
        applyPreset: applied,
        ...(executionMode ? { mode: executionMode } : {}),
        ...(appendedSystem.length > 0 ? { appendSystem: appendedSystem } : {}),
        ...(appendedSystem.length > 0 && currentSystem.length === ctx.system.length + appendedSystem.length
          ? {}
          : { system: currentSystem }),
        ...(currentMessages === ctx.messages ? {} : { messages: currentMessages }),
        activePresetBinding: activeBinding,
      }
    },
    async runOnSubagentCompleted(ctx) {
      for (const handlers of registered.values()) {
        if (!handlers.onSubagentCompleted) continue
        const result = await handlers.onSubagentCompleted(ctx)
        if (result?.handled) return result
      }
      return undefined
    },
    async runOnTurnCompleted(ctx) {
      for (const handlers of registered.values()) {
        if (!handlers.onTurnCompleted) continue
        const result = await handlers.onTurnCompleted(ctx)
        if (result?.handled) return result
      }
      return undefined
    },
  }
}

/** Shared runtime hook bus where `@opentrope/story-core` attaches its assembly & Stream-to-Disk hooks. */
export const registry: OpenTropeHookBus = createOpenTropeHookBus()

export interface MutableSessionHookView {
  system: SessionContext["system"]
  messages: SessionContext["messages"]
  tools: SessionContext["tools"]
  options: SessionContext["options"]
}

/**
 * Applies a Stream-to-Disk or tool-turn convergence directive directly to an OpenCode `SessionContext`.
 * - Creative `streamToDisk` turns unmount host `write`/`edit`/`patch` tools so the bound preset owns
 *   `messages`, sampling parameters, and trailing assistant prefills cleanly.
 * - Tool-calling orchestration turns clamp temperature and strip trailing assistant prefills.
 */
export function applyCreativeTurnToSessionContext(
  sessionCtx: MutableSessionHookView,
  directive: CreativeTurnDirective,
  streamConfig?: StreamToDiskConfig,
): void {
  const streamEnabled = streamConfig?.enabled !== false
  const shouldStripHostTools =
    directive.streamToDisk && streamEnabled && (directive.unmountHostTools ?? streamConfig?.strip_host_tools ?? true)

  if (directive.system) {
    sessionCtx.system = directive.system.filter((text) => text.length > 0).map((text) => SystemPart.make(text))
  } else if (directive.appendSystem && directive.appendSystem.length > 0) {
    for (const text of directive.appendSystem) {
      if (text.length > 0) sessionCtx.system.push(SystemPart.make(text))
    }
  }
  if (directive.messages) {
    sessionCtx.messages = [...directive.messages]
  }

  if (shouldStripHostTools) {
    const toRemove = new Set([...HOST_FILE_MUTATION_TOOLS, ...(directive.unmountToolNames ?? [])])
    for (const toolName of Object.keys(sessionCtx.tools)) {
      if (toRemove.has(toolName)) delete sessionCtx.tools[toolName]
    }
    if (directive.samplingOverrides) {
      const { temperature, topP, topK, maxTokens } = directive.samplingOverrides
      if (temperature !== undefined) sessionCtx.options.temperature = temperature
      if (topP !== undefined) sessionCtx.options.topP = topP
      if (topK !== undefined) sessionCtx.options.topK = topK
      if (maxTokens !== undefined) sessionCtx.options.maxTokens = maxTokens
    }
    return
  }

  // Light build_preset leaves tools, messages, and sampling parameters intact.
  if (directive.executionMode === "light") {
    return
  }

  // Tool-calling orchestration turn: converge temperature & strip trailing assistant prefill
  const maxToolTemp = directive.clampToolTurnTemperature ?? streamConfig?.clamp_tool_turn_temperature ?? 0.7
  if (typeof sessionCtx.options.temperature === "number" && sessionCtx.options.temperature > maxToolTemp) {
    sessionCtx.options.temperature = maxToolTemp
  }

  const stripPrefill = directive.stripTrailingPrefill ?? streamConfig?.strip_prefill_on_tool_turns ?? true
  if (stripPrefill && sessionCtx.messages.length > 0) {
    while (sessionCtx.messages.length > 0) {
      const tail = sessionCtx.messages[sessionCtx.messages.length - 1]
      if (!tail || tail.role !== "assistant" || hasStructuredMessageParts([tail])) break
      sessionCtx.messages.pop()
    }
  }
}
