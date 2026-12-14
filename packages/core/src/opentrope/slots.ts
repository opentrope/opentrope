export * as OpenTropeSlots from "./slots.js"

import type { Context as PluginContext } from "@opencode/plugin/effect/plugin"
import type { Config as ConfigSchema, Entry } from "@opencode/schema/config"
import type { ConfigModel } from "@opencode/schema/config/model"
import type { ConfigOpenTrope } from "@opencode/schema/config/opentrope"
import { Effect, Option, Stream } from "effect"
import { Config } from "../config.js"

export type ModelSlotName = ConfigOpenTrope.ModelSlotName
export type PrimaryMode = ConfigOpenTrope.PrimaryMode
export type PresetBinding = ConfigOpenTrope.PresetBinding
export type StreamToDiskConfig = ConfigOpenTrope.StreamToDisk

export interface ModelSelectionRef {
  readonly providerID: string
  readonly model: string
  readonly variant?: string
}

export interface ResolvedModelSlot {
  readonly requestedSlot: ModelSlotName
  readonly resolvedFrom: ModelSlotName | "default_model" | "fallback"
  readonly selection: ModelSelectionRef
}

export const AGENT_SLOT_DEFAULTS: Readonly<Record<string, ModelSlotName>> = {
  // Primary writing & RP modes / agents -> main creative slot
  write: "main",
  tavern: "main",
  "narrative-writer": "main",
  // Planning, architecture & character design -> planner slot
  plan: "planner",
  "story-architect": "planner",
  "character-designer": "planner",
  "story-researcher": "planner",
  // Low-cost background extraction, auditing, summaries & utility agents -> logistics slot
  "chapter-extractor": "logistics",
  "consistency-checker": "logistics",
  "story-explorer": "logistics",
  "style-auditor": "logistics",
  title: "logistics",
  summary: "logistics",
  compaction: "logistics",
}

const SLOT_FALLBACK_ORDER: Readonly<Record<ModelSlotName, readonly ModelSlotName[]>> = {
  main: ["main"],
  planner: ["planner", "main"],
  logistics: ["logistics", "planner", "main"],
}

export interface OpenTropeSlotConfigInput {
  readonly model?: ModelSelectionRef | ConfigModel.Selection
  readonly opentrope?: {
    readonly models?: {
      readonly main?: ModelSelectionRef | ConfigModel.Selection
      readonly planner?: ModelSelectionRef | ConfigModel.Selection
      readonly logistics?: ModelSelectionRef | ConfigModel.Selection
    }
  }
}

export function resolveModelSlot(
  config: OpenTropeSlotConfigInput | undefined,
  slot: ModelSlotName,
  fallback?: ModelSelectionRef,
): ResolvedModelSlot | undefined {
  const slots = config?.opentrope?.models
  for (const candidate of SLOT_FALLBACK_ORDER[slot]) {
    const selection = slots?.[candidate]
    if (selection) {
      return {
        requestedSlot: slot,
        resolvedFrom: candidate,
        selection: {
          providerID: String(selection.providerID),
          model: String(selection.model),
          ...(selection.variant !== undefined ? { variant: String(selection.variant) } : {}),
        },
      }
    }
  }
  if (config?.model) {
    return {
      requestedSlot: slot,
      resolvedFrom: "default_model",
      selection: {
        providerID: String(config.model.providerID),
        model: String(config.model.model),
        ...(config.model.variant !== undefined ? { variant: String(config.model.variant) } : {}),
      },
    }
  }
  if (fallback) {
    return {
      requestedSlot: slot,
      resolvedFrom: "fallback",
      selection: fallback,
    }
  }
  return undefined
}

export function slotForAgent(agentID: string): ModelSlotName {
  return AGENT_SLOT_DEFAULTS[agentID.trim().toLowerCase()] ?? "main"
}

export function resolveSlotForAgent(
  config: OpenTropeSlotConfigInput | undefined,
  agentID: string,
  fallback?: ModelSelectionRef,
): ResolvedModelSlot | undefined {
  return resolveModelSlot(config, slotForAgent(agentID), fallback)
}

/**
 * Case-insensitive glob matcher supporting `*` (any chars) and `?` (single char).
 */
export function globMatch(pattern: string, value: string): boolean {
  const escaped = pattern
    .trim()
    .toLowerCase()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  return new RegExp(`^${escaped}$`, "u").test(value.trim().toLowerCase())
}

function specificityScore(pattern: string): number {
  const trimmed = pattern.trim()
  if (trimmed === "*") return 0
  let score = 0
  for (const ch of trimmed) {
    if (ch === "*") score += 1
    else if (ch === "?") score += 2
    else score += 10
  }
  if (!trimmed.includes("*") && !trimmed.includes("?")) score += 1000
  return score
}

export interface PresetBindingLike {
  readonly provider_id: string
  readonly model_glob: string
  readonly preset: string
  readonly overlay?: {
    readonly plan?: Readonly<Record<string, boolean>>
    readonly write?: Readonly<Record<string, boolean>>
    readonly tavern?: Readonly<Record<string, boolean>>
    readonly build?: Readonly<Record<string, boolean>>
  }
  readonly priority?: number
  readonly enabled?: boolean
}

/**
 * Resolves the highest-specificity (then highest-priority, then latest) preset binding
 * matching `(providerID, modelID)`.
 */
export function matchPresetBinding<T extends PresetBindingLike>(
  bindings: readonly T[] | undefined,
  providerID: string,
  modelID: string,
): T | undefined {
  if (!bindings || bindings.length === 0) return undefined
  let best: { readonly binding: T; readonly providerScore: number; readonly modelScore: number; readonly priority: number; readonly index: number } | undefined

  for (let index = 0; index < bindings.length; index++) {
    const binding = bindings[index]!
    if (binding.enabled === false) continue
    if (!globMatch(binding.provider_id, providerID)) continue
    if (!globMatch(binding.model_glob, modelID)) continue

    const providerScore = specificityScore(binding.provider_id)
    const modelScore = specificityScore(binding.model_glob)
    const priority = binding.priority ?? 0

    if (
      !best ||
      providerScore > best.providerScore ||
      (providerScore === best.providerScore && modelScore > best.modelScore) ||
      (providerScore === best.providerScore && modelScore === best.modelScore && priority > best.priority) ||
      (providerScore === best.providerScore && modelScore === best.modelScore && priority === best.priority && index > best.index)
    ) {
      best = { binding, providerScore, modelScore, priority, index }
    }
  }

  return best?.binding
}

export interface MergedOpenTropeConfig {
  readonly mode?: PrimaryMode
  readonly build_preset: ConfigOpenTrope.BuildPresetMode
  readonly locale: ConfigOpenTrope.Locale
  readonly settlement: ConfigOpenTrope.SettlementMode
  readonly experimental: {
    readonly subscription_logins: boolean
  }
  readonly models: {
    readonly main?: ModelSelectionRef
    readonly planner?: ModelSelectionRef
    readonly logistics?: ModelSelectionRef
  }
  readonly preset_bindings: readonly PresetBindingLike[]
  readonly stream_to_disk: {
    readonly enabled: boolean
    readonly strip_host_tools: boolean
    readonly clamp_tool_turn_temperature: number
    readonly strip_prefill_on_tool_turns: boolean
  }
}

export function mergeOpenTropeConfig(entries: readonly Entry[]): MergedOpenTropeConfig {
  let mode: PrimaryMode | undefined
  let buildPreset: ConfigOpenTrope.BuildPresetMode = "off"
  let locale: ConfigOpenTrope.Locale = "en"
  let settlement: ConfigOpenTrope.SettlementMode = "auto"
  let subscriptionLogins = false
  let main: ModelSelectionRef | undefined
  let planner: ModelSelectionRef | undefined
  let logistics: ModelSelectionRef | undefined
  const bindings: PresetBindingLike[] = []
  let enabled = true
  let stripHostTools = true
  let clampTemp = 0.7
  let stripPrefill = true

  for (const entry of entries) {
    if (entry.type !== "document") continue
    const info: ConfigSchema.Info = entry.info
    const ot = info.opentrope
    if (!ot) continue
    if (ot.mode !== undefined) mode = ot.mode
    if (ot.build_preset !== undefined) buildPreset = ot.build_preset
    if (ot.locale !== undefined) locale = ot.locale
    if (ot.settlement !== undefined) settlement = ot.settlement
    if (ot.experimental?.subscription_logins !== undefined) {
      subscriptionLogins = ot.experimental.subscription_logins
    }
    if (ot.models?.main) main = toRef(ot.models.main)
    if (ot.models?.planner) planner = toRef(ot.models.planner)
    if (ot.models?.logistics) logistics = toRef(ot.models.logistics)
    if (ot.preset_bindings) bindings.push(...ot.preset_bindings)
    if (ot.stream_to_disk?.enabled !== undefined) enabled = ot.stream_to_disk.enabled
    if (ot.stream_to_disk?.strip_host_tools !== undefined) stripHostTools = ot.stream_to_disk.strip_host_tools
    if (ot.stream_to_disk?.clamp_tool_turn_temperature !== undefined) {
      clampTemp = ot.stream_to_disk.clamp_tool_turn_temperature
    }
    if (ot.stream_to_disk?.strip_prefill_on_tool_turns !== undefined) {
      stripPrefill = ot.stream_to_disk.strip_prefill_on_tool_turns
    }
  }

  return {
    ...(mode !== undefined ? { mode } : {}),
    build_preset: buildPreset,
    locale,
    settlement,
    experimental: {
      subscription_logins: subscriptionLogins,
    },
    models: {
      ...(main ? { main } : {}),
      ...(planner ? { planner } : {}),
      ...(logistics ? { logistics } : {}),
    },
    preset_bindings: bindings,
    stream_to_disk: {
      enabled,
      strip_host_tools: stripHostTools,
      clamp_tool_turn_temperature: clampTemp,
      strip_prefill_on_tool_turns: stripPrefill,
    },
  }
}

export const readOpenTropeConfig = Effect.fn("OpenTropeSlots.readOpenTropeConfig")(function* () {
  const service = yield* Effect.serviceOption(Config.Service)
  const entries = Option.isSome(service) ? yield* service.value.entries() : []
  return mergeOpenTropeConfig(entries)
})

export const subscriptionLoginsEnabled = () =>
  readOpenTropeConfig().pipe(Effect.map((cfg) => cfg.experimental.subscription_logins))

/**
 * Watches `config.updated` for changes to `opentrope.experimental.subscription_logins`,
 * invokes `onChange` when the merged flag flips, and reloads integrations & providers.
 */
export const watchSubscriptionLogins = Effect.fn("OpenTropeSlots.watchSubscriptionLogins")(function* (
  ctx: Pick<PluginContext, "event" | "integration" | "provider">,
  initial: boolean,
  onChange: (enabled: boolean) => void,
) {
  let current = initial
  yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
    Stream.runForEach(() =>
      Effect.gen(function* () {
        const next = yield* subscriptionLoginsEnabled()
        if (next === current) return
        current = next
        onChange(next)
        yield* ctx.integration.reload().pipe(Effect.andThen(ctx.provider.reload()))
      }),
    ),
    Effect.forkScoped({ startImmediately: true }),
  )
})

export function extractDefaultModelFromEntries(entries: readonly Entry[]): ModelSelectionRef | undefined {
  let latest: ModelSelectionRef | undefined
  for (const entry of entries) {
    if (entry.type !== "document" || !entry.info || typeof entry.info !== "object") continue
    const model = entry.info.model
    if (model && typeof model.providerID === "string" && typeof model.model === "string") {
      latest = toRef(model)
    }
  }
  return latest
}

function toRef(selection: ConfigModel.Selection): ModelSelectionRef {
  return {
    providerID: String(selection.providerID),
    model: String(selection.model),
    ...(selection.variant !== undefined ? { variant: String(selection.variant) } : {}),
  }
}
