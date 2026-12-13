// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// 3-Mode Tab Bar Controller (plan / write / tavern), write-protection policies,
// and (provider, model) -> preset glob resolution.

import { createMemo, createSignal } from "solid-js"
import { getLocalizedModeCopy, tr } from "./i18n"
import type { ActivePresetResolution, ModePolicy, PresetBindingSpec, PrimaryMode, StoryLocale } from "./types"

export const PRIMARY_MODE_ORDER: readonly PrimaryMode[] = ["plan", "write", "tavern"] as const

export const MODE_POLICIES: Readonly<Record<PrimaryMode, ModePolicy>> = {
  plan: {
    mode: "plan",
    label: "Plan",
    shortLabel: "plan",
    description: "Project setup, character cards, worldbooks & outlines (manuscript read-only)",
    bodyReadOnly: true,
    lockBadge: "🔒 Body RO",
    suppressCodingLsp: true,
    streamToDisk: false,
    allowBranchFork: false,
    overlayProfile: "write",
    editableRoots: ["设定/", "大纲/"],
    protectedRoots: ["正文/"],
  },
  write: {
    mode: "write",
    label: "Write",
    shortLabel: "write",
    description: "Drafting, revision & Stream-to-Disk canonical manuscript prose",
    bodyReadOnly: false,
    lockBadge: null,
    suppressCodingLsp: true,
    streamToDisk: true,
    allowBranchFork: false,
    overlayProfile: "write",
    editableRoots: ["设定/", "大纲/", "正文/", "追踪/"],
    protectedRoots: [],
  },
  tavern: {
    mode: "tavern",
    label: "Tavern",
    shortLabel: "tavern",
    description: "CoW branches, floor roleplay, rollback & 1-click outline/chapter conversion",
    bodyReadOnly: false,
    lockBadge: null,
    suppressCodingLsp: true,
    streamToDisk: false,
    allowBranchFork: true,
    overlayProfile: "tavern",
    editableRoots: ["追踪/branches/"],
    protectedRoots: [],
  },
}

export function isPrimaryMode(value: unknown): value is PrimaryMode {
  return value === "plan" || value === "write" || value === "tavern"
}

export function getModePolicy(mode: PrimaryMode, locale: StoryLocale = "en"): ModePolicy {
  const base = MODE_POLICIES[mode]
  const localized = getLocalizedModeCopy(mode, locale)
  return {
    ...base,
    label: localized.label,
    shortLabel: localized.shortLabel,
    description: localized.description,
    lockBadge: localized.lockBadge,
  }
}

/**
 * Matches a glob pattern containing `*` and `?` wildcards (case-insensitive).
 */
export function matchesGlobPattern(pattern: string, value: string): boolean {
  const normPattern = pattern.trim().toLowerCase()
  const normValue = value.trim().toLowerCase()
  if (!normPattern) return false
  if (normPattern === "*") return true

  const escaped = normPattern.replace(/[.+^${}()|[\]\\]/g, "\\$&")
  const regexBody = escaped.replace(/\*/g, ".*").replace(/\?/g, ".")
  return new RegExp(`^${regexBody}$`, "i").test(normValue)
}

function specificityScore(binding: PresetBindingSpec): number {
  const providerScore = binding.provider_id === "*" ? 0 : binding.provider_id.includes("*") ? 10 : 50
  const modelLiteralChars = binding.model_glob.replace(/[*?]/g, "").length
  const modelExactBonus = binding.model_glob.includes("*") || binding.model_glob.includes("?") ? 0 : 100
  return providerScore + modelExactBonus + modelLiteralChars
}

/**
 * Resolves the highest-specificity enabled preset binding matching `(providerId, modelId)`.
 */
export function resolveActivePresetBinding(
  bindings: readonly PresetBindingSpec[],
  providerId: string,
  modelId: string,
): ActivePresetResolution {
  const cleanProvider = providerId.trim()
  const cleanModel = modelId.trim()

  let best: PresetBindingSpec | null = null
  let bestScore = -1
  let bestPriority = Number.NEGATIVE_INFINITY

  for (const rule of bindings) {
    if (rule.enabled === false) continue
    if (!matchesGlobPattern(rule.provider_id, cleanProvider)) continue
    if (!matchesGlobPattern(rule.model_glob, cleanModel)) continue

    const score = specificityScore(rule)
    const priority = rule.priority ?? 0
    if (score > bestScore || (score === bestScore && priority > bestPriority)) {
      best = rule
      bestScore = score
      bestPriority = priority
    }
  }

  const overlayName = typeof best?.overlay === "string" ? best.overlay : null

  return {
    providerId: cleanProvider,
    modelId: cleanModel,
    presetName: best?.preset ?? null,
    overlayName,
    matchedRule: best,
  }
}

export function formatPresetIndicator(
  resolution: ActivePresetResolution,
  mode?: PrimaryMode,
  locale: StoryLocale = "en",
): string {
  const modelLabel =
    resolution.providerId && resolution.modelId
      ? `${resolution.providerId}/${resolution.modelId}`
      : resolution.modelId || resolution.providerId || tr(locale, "No model", "未选择模型")

  if (!resolution.presetName) {
    return `${modelLabel} -> (${tr(locale, "direct preset", "默认直出")})`
  }
  const overlayTag = resolution.overlayName ?? (mode ? MODE_POLICIES[mode].overlayProfile : undefined)
  return overlayTag ? `${modelLabel} -> ${resolution.presetName} [${overlayTag}]` : `${modelLabel} -> ${resolution.presetName}`
}

/**
 * Checks whether writing to a workspace-relative path is permitted under the active mode.
 */
export function canWriteWorkspacePath(
  mode: PrimaryMode,
  relativePath: string,
  locale: StoryLocale = "en",
): { readonly allowed: boolean; readonly reason?: string } {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\.?\//, "")
  const policy = getModePolicy(mode, locale)

  if (policy.bodyReadOnly && (normalized === "正文" || normalized.startsWith("正文/"))) {
    return {
      allowed: false,
      reason: tr(
        locale,
        "Plan mode protects manuscript prose as read-only; switch to Write mode before drafting chapters.",
        "当前处于 plan（策划排纲）模式，正文/ 目录受物理只读保护，请切换至 write 模式后再落盘正文。",
      ),
    }
  }

  return { allowed: true }
}

export interface ModeControllerOptions {
  readonly initialMode?: PrimaryMode
  readonly initialBranchName?: string
  readonly initialProviderId?: string
  readonly initialModelId?: string
  readonly initialLocale?: StoryLocale
  readonly presetBindings?: readonly PresetBindingSpec[]
  readonly onModeChange?: (next: PrimaryMode, previous: PrimaryMode) => void
}

export interface ModeController {
  readonly mode: () => PrimaryMode
  readonly locale: () => StoryLocale
  readonly policy: () => ModePolicy
  readonly activeBranchName: () => string
  readonly providerId: () => string
  readonly modelId: () => string
  readonly presetBindings: () => readonly PresetBindingSpec[]
  readonly presetResolution: () => ActivePresetResolution
  readonly presetIndicator: () => string
  readonly bodyReadOnlyLocked: () => boolean
  readonly setMode: (next: PrimaryMode) => void
  readonly syncMode: (next: PrimaryMode) => void
  readonly setLocale: (locale: StoryLocale) => void
  readonly cycleMode: (direction?: 1 | -1) => PrimaryMode
  readonly setActiveBranchName: (name: string) => void
  readonly setModelSelection: (providerId: string, modelId: string) => void
  readonly setPresetBindings: (bindings: readonly PresetBindingSpec[]) => void
  readonly canWritePath: (relativePath: string) => { readonly allowed: boolean; readonly reason?: string }
  readonly formatStatusLine: () => string
}

export function createModeController(options?: ModeControllerOptions): ModeController {
  const [mode, setModeSignal] = createSignal<PrimaryMode>(options?.initialMode ?? "write")
  const [locale, setLocale] = createSignal<StoryLocale>(options?.initialLocale ?? "en")
  const [activeBranchName, setActiveBranchName] = createSignal<string>(options?.initialBranchName ?? "main")
  const [providerId, setProviderId] = createSignal<string>(options?.initialProviderId ?? "")
  const [modelId, setModelId] = createSignal<string>(options?.initialModelId ?? "")
  const [presetBindings, setPresetBindings] = createSignal<readonly PresetBindingSpec[]>(options?.presetBindings ?? [])

  const policy = createMemo(() => getModePolicy(mode(), locale()))
  const bodyReadOnlyLocked = createMemo(() => policy().bodyReadOnly)
  const presetResolution = createMemo(() => resolveActivePresetBinding(presetBindings(), providerId(), modelId()))
  const presetIndicator = createMemo(() => formatPresetIndicator(presetResolution(), mode(), locale()))

  const setMode = (next: PrimaryMode) => {
    const prev = mode()
    if (prev === next) return
    setModeSignal(next)
    options?.onModeChange?.(next, prev)
  }

  const syncMode = (next: PrimaryMode) => {
    if (mode() === next) return
    setModeSignal(next)
  }

  const cycleMode = (direction: 1 | -1 = 1): PrimaryMode => {
    const idx = PRIMARY_MODE_ORDER.indexOf(mode())
    const nextIdx = (idx + direction + PRIMARY_MODE_ORDER.length) % PRIMARY_MODE_ORDER.length
    const next = PRIMARY_MODE_ORDER[nextIdx]
    setMode(next)
    return next
  }

  const setModelSelection = (nextProviderId: string, nextModelId: string) => {
    setProviderId(nextProviderId)
    setModelId(nextModelId)
  }

  const canWritePath = (relativePath: string) => canWriteWorkspacePath(mode(), relativePath, locale())

  const formatStatusLine = (): string => {
    const currentPolicy = policy()
    const parts: string[] = [`[${currentPolicy.shortLabel}:${currentPolicy.label}]`]
    if (currentPolicy.lockBadge) {
      parts.push(currentPolicy.lockBadge)
    }
    if (currentPolicy.mode === "tavern") {
      parts.push(`⎇ ${tr(locale(), "Branch", "分支")}:${activeBranchName() || "trial"}`)
    }
    parts.push(presetIndicator())
    return parts.join("  ")
  }

  return {
    mode,
    locale,
    policy,
    activeBranchName,
    providerId,
    modelId,
    presetBindings,
    presetResolution,
    presetIndicator,
    bodyReadOnlyLocked,
    setMode,
    syncMode,
    setLocale,
    cycleMode,
    setActiveBranchName,
    setModelSelection,
    setPresetBindings,
    canWritePath,
    formatStatusLine,
  }
}
