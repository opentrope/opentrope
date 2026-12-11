// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// 3-Mode Tab Bar Controller (plan / write / tavern), write-protection policies,
// and (provider, model) -> preset glob resolution.

import { createMemo, createSignal } from "solid-js"
import type { ActivePresetResolution, ModePolicy, PresetBindingSpec, PrimaryMode } from "./types"

export const PRIMARY_MODE_ORDER: readonly PrimaryMode[] = ["plan", "write", "tavern"] as const

export const MODE_POLICIES: Readonly<Record<PrimaryMode, ModePolicy>> = {
  plan: {
    mode: "plan",
    label: "策划排纲",
    shortLabel: "plan",
    description: "立项 · 角色卡 · 世界书 · 卷纲 · 细纲（物理只读保护 正文/）",
    bodyReadOnly: true,
    lockBadge: "🔒 正文/ 只读",
    suppressCodingLsp: true,
    streamToDisk: false,
    allowBranchFork: false,
    overlayProfile: "write",
    editableRoots: ["设定/", "大纲/"],
    protectedRoots: ["正文/"],
  },
  write: {
    mode: "write",
    label: "正文落盘",
    shortLabel: "write",
    description: "写章 · 日更 · 回炉 · 审稿 · 去AI味（Stream-to-Disk 推进主线）",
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
    label: "剧场推演",
    shortLabel: "tavern",
    description: "CoW 快照分支 · 楼层扮演 · 试戏回滚 · 一键提炼细纲/收编正文",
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

export function getModePolicy(mode: PrimaryMode): ModePolicy {
  return MODE_POLICIES[mode]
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

export function formatPresetIndicator(resolution: ActivePresetResolution, mode?: PrimaryMode): string {
  const modelLabel =
    resolution.providerId && resolution.modelId
      ? `${resolution.providerId}/${resolution.modelId}`
      : resolution.modelId || resolution.providerId || "未选择模型"

  if (!resolution.presetName) {
    return `${modelLabel} -> (默认直出)`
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
): { readonly allowed: boolean; readonly reason?: string } {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\.?\//, "")
  const policy = MODE_POLICIES[mode]

  if (policy.bodyReadOnly && (normalized === "正文" || normalized.startsWith("正文/"))) {
    return {
      allowed: false,
      reason: "当前处于 plan（策划排纲）模式，正文/ 目录受物理只读保护，请切换至 write 模式后再落盘正文。",
    }
  }

  return { allowed: true }
}

export interface ModeControllerOptions {
  readonly initialMode?: PrimaryMode
  readonly initialBranchName?: string
  readonly initialProviderId?: string
  readonly initialModelId?: string
  readonly presetBindings?: readonly PresetBindingSpec[]
  readonly onModeChange?: (next: PrimaryMode, previous: PrimaryMode) => void
}

export interface ModeController {
  readonly mode: () => PrimaryMode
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
  readonly cycleMode: (direction?: 1 | -1) => PrimaryMode
  readonly setActiveBranchName: (name: string) => void
  readonly setModelSelection: (providerId: string, modelId: string) => void
  readonly setPresetBindings: (bindings: readonly PresetBindingSpec[]) => void
  readonly canWritePath: (relativePath: string) => { readonly allowed: boolean; readonly reason?: string }
  readonly formatStatusLine: () => string
}

export function createModeController(options?: ModeControllerOptions): ModeController {
  const [mode, setModeSignal] = createSignal<PrimaryMode>(options?.initialMode ?? "write")
  const [activeBranchName, setActiveBranchName] = createSignal<string>(options?.initialBranchName ?? "main")
  const [providerId, setProviderId] = createSignal<string>(options?.initialProviderId ?? "")
  const [modelId, setModelId] = createSignal<string>(options?.initialModelId ?? "")
  const [presetBindings, setPresetBindings] = createSignal<readonly PresetBindingSpec[]>(options?.presetBindings ?? [])

  const policy = createMemo(() => MODE_POLICIES[mode()])
  const bodyReadOnlyLocked = createMemo(() => policy().bodyReadOnly)
  const presetResolution = createMemo(() => resolveActivePresetBinding(presetBindings(), providerId(), modelId()))
  const presetIndicator = createMemo(() => formatPresetIndicator(presetResolution(), mode()))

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

  const canWritePath = (relativePath: string) => canWriteWorkspacePath(mode(), relativePath)

  const formatStatusLine = (): string => {
    const currentPolicy = policy()
    const parts: string[] = [`[${currentPolicy.shortLabel}:${currentPolicy.label}]`]
    if (currentPolicy.lockBadge) {
      parts.push(currentPolicy.lockBadge)
    }
    if (currentPolicy.mode === "tavern") {
      parts.push(`⎇ 分支:${activeBranchName() || "trial"}`)
    }
    parts.push(presetIndicator())
    return parts.join("  ")
  }

  return {
    mode,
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
    cycleMode,
    setActiveBranchName,
    setModelSelection,
    setPresetBindings,
    canWritePath,
    formatStatusLine,
  }
}
