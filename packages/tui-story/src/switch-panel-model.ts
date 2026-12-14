// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Preset & Worldbook Switch Controller:
// - Interactive toggle list for 100+ preset prompt blocks & regex scripts
// - Non-destructive tavern / write mode Overlays (NEVER mutates original Preset JSON)
// - Worldbook route/style exclusive & multi-select switch groups
// - alternate_greetings selector with Chapter 1 outline seed conversion

import { batch, createMemo, createSignal } from "solid-js"
import { degradeRichTextForTerminal, degradeValuePreview } from "./degrader"
import { tr } from "./i18n"
import type {
  FoldedBlock,
  GreetingOption,
  ModeSwitchOverlay,
  OverlayProfile,
  PresetDefinition,
  PresetFileOption,
  PresetOverlayBundle,
  PresetPromptBlock,
  PresetRegexScript,
  StoryLocale,
  StyleGuideSectionItem,
  WorldbookSwitchGroup,
} from "./types"

export type SwitchSubTab = "prompts" | "regex" | "style" | "worldbook"
export const SWITCH_SUB_TAB_ORDER: readonly SwitchSubTab[] = ["prompts", "regex", "style", "worldbook"] as const
export type PromptFilterMode = "all" | "enabled" | "overridden" | "rp_conflict"
export const OVERLAY_PROFILE_ORDER: readonly OverlayProfile[] = ["plan", "write", "tavern", "build"] as const

export interface EffectivePromptRow {
  readonly block: PresetPromptBlock
  readonly baseEnabled: boolean
  readonly rpConflictReason: string | null
  readonly autoDisabledInWrite: boolean
  readonly hasOverride: boolean
  readonly overrideValue: boolean | undefined
  readonly effectiveEnabled: boolean
  readonly category: string
}

export interface EffectiveRegexRow {
  readonly script: PresetRegexScript
  readonly baseEnabled: boolean
  readonly hasOverride: boolean
  readonly overrideValue: boolean | undefined
  readonly effectiveEnabled: boolean
}

export interface RenderedGreetingItem {
  readonly option: GreetingOption
  readonly preview: string
  readonly cleanProse: string
  readonly foldedBlocks: readonly FoldedBlock[]
  readonly isSelected: boolean
}

export interface Chapter1SeedPayload {
  readonly greetingIndex: number
  readonly label: string
  readonly cleanSeedText: string
  readonly statusFields: ReadonlyArray<{ readonly key: string; readonly value: string }>
}

const RP_CONFLICT_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp
  readonly reasonEn: string
  readonly reasonZh: string
}> = [
  {
    pattern: /(?:第二人称|second[\s-]?person|refer to\s+\{\{user\}\}\s+as\s+"?you"?|称呼\s*\{\{user\}\}\s*为[“"]?你)/i,
    reasonEn: "Forces 2nd-person {{user}} POV (RP-only)",
    reasonZh: "强制第二人称 {{user}} 视角（仅限 RP）",
  },
  {
    pattern: /(?:防抢话|不要替(?:用户|玩家|\{\{user\}\})(?:行动|说话|决定)|never\s+(?:act|speak|decide)\s+for\s+\{\{user\}\}|no\s+godmod)/i,
    reasonEn: "Anti-godmod rule for {{user}} (RP-only)",
    reasonZh: "防抢话/禁止代演 {{user}} 规则（仅限 RP）",
  },
  {
    pattern: /(?:多选互动|互动选项|行动选项|提供\s*[2-6]\s*(?:个|条).{0,8}选项|choice\s+buttons?|action\s+options?)/i,
    reasonEn: "Interactive choice buttons (auto-suppressed in Write mode)",
    reasonZh: "交互式多选按钮输出（写书模式自动屏蔽）",
  },
  {
    pattern: /(?:<script\b|<iframe\b|html\s*状态栏|前端卡片|前端状态面板|generate\s+html\s+status)/i,
    reasonEn: "HTML/Script card directive (auto-suppressed in Write mode)",
    reasonZh: "前端 HTML/Script 卡片渲染指令（写书模式自动屏蔽）",
  },
]

/**
 * Inspects a Preset prompt block to determine whether it contains RP-only instructions
 * that should be auto-suppressed when entering `write` (novel writing) mode.
 */
export function detectRpConflictReason(block: PresetPromptBlock, locale: StoryLocale = "en"): string | null {
  if (block.marker) return null
  const combined = `${block.name}\n${block.content}`
  for (const rule of RP_CONFLICT_PATTERNS) {
    if (rule.pattern.test(combined)) return locale === "zh" ? rule.reasonZh : rule.reasonEn
  }
  return null
}

export function inferPromptCategory(block: PresetPromptBlock): string {
  if (block.category) return block.category
  if (block.marker) return "marker"
  const text = `${block.identifier} ${block.name}`.toLowerCase()
  if (/cot|think|思维链|推理|规划/.test(text)) return "cot"
  if (/style|文风|文笔|描写|叙事|润色|节奏/.test(text)) return "style"
  if (/nsfw|jailbreak|越狱|破限|规则|system/.test(text)) return "system"
  if (/status|状态栏|变量|mvu|html|前端|面板/.test(text)) return "status"
  if (/rp|角色扮演|防抢话|互动|选项|第二人称/.test(text)) return "rp"
  return "general"
}

function cloneOverlayProfile(mode: OverlayProfile, source?: ModeSwitchOverlay): ModeSwitchOverlay {
  if (!source) return createEmptyOverlay(mode)
  return {
    mode,
    promptOverrides: { ...source.promptOverrides },
    regexOverrides: { ...source.regexOverrides },
    ...(source.worldbookOverrides ? { worldbookOverrides: { ...source.worldbookOverrides } } : {}),
    ...(source.styleSectionOverrides ? { styleSectionOverrides: { ...source.styleSectionOverrides } } : {}),
    updatedAt: source.updatedAt,
  }
}

export function createEmptyOverlay(mode: OverlayProfile): ModeSwitchOverlay {
  return {
    mode,
    promptOverrides: {},
    regexOverrides: {},
    worldbookOverrides: {},
    styleSectionOverrides: {},
  }
}

export function createInitialOverlayBundle(
  preset: PresetDefinition,
  initial?: Partial<PresetOverlayBundle>,
): PresetOverlayBundle {
  const write = cloneOverlayProfile("write", initial?.write)
  return {
    presetId: preset.id,
    presetName: preset.name,
    plan: cloneOverlayProfile("plan", initial?.plan ?? initial?.write),
    write,
    tavern: cloneOverlayProfile("tavern", initial?.tavern),
    build: cloneOverlayProfile("build", initial?.build ?? initial?.write),
  }
}

export function resolveEffectivePromptRow(
  block: PresetPromptBlock,
  mode: OverlayProfile,
  overlay: ModeSwitchOverlay,
  locale: StoryLocale = "en",
): EffectivePromptRow {
  const rpConflictReason = detectRpConflictReason(block, locale)
  const autoDisabledInWrite = mode !== "tavern" && rpConflictReason !== null
  const hasOverride = Object.prototype.hasOwnProperty.call(overlay.promptOverrides, block.identifier)
  const overrideValue = hasOverride ? overlay.promptOverrides[block.identifier] : undefined
  const defaultEffective = autoDisabledInWrite ? false : block.enabled
  const effectiveEnabled = hasOverride ? Boolean(overrideValue) : defaultEffective

  return {
    block,
    baseEnabled: block.enabled,
    rpConflictReason,
    autoDisabledInWrite,
    hasOverride,
    overrideValue,
    effectiveEnabled,
    category: inferPromptCategory(block),
  }
}

export function resolveEffectiveRegexRow(
  script: PresetRegexScript,
  overlay: ModeSwitchOverlay,
): EffectiveRegexRow {
  const baseEnabled = !script.disabled
  const hasOverride = Object.prototype.hasOwnProperty.call(overlay.regexOverrides, script.id)
  const overrideValue = hasOverride ? overlay.regexOverrides[script.id] : undefined
  const effectiveEnabled = hasOverride ? Boolean(overrideValue) : baseEnabled

  return {
    script,
    baseEnabled,
    hasOverride,
    overrideValue,
    effectiveEnabled,
  }
}

/**
 * Pure non-destructive overlay toggle: returns a NEW `PresetOverlayBundle`
 * without ever mutating the original `PresetDefinition`.
 */
export function togglePromptInOverlay(
  preset: PresetDefinition,
  bundle: PresetOverlayBundle,
  mode: OverlayProfile,
  identifier: string,
): PresetOverlayBundle {
  const block = preset.prompts.find((p) => p.identifier === identifier)
  if (!block) return bundle

  const currentModeOverlay = bundle[mode] ?? createEmptyOverlay(mode)
  const resolved = resolveEffectivePromptRow(block, mode, currentModeOverlay)
  const nextEffective = !resolved.effectiveEnabled
  const defaultEffective = resolved.autoDisabledInWrite ? false : resolved.baseEnabled

  const nextPromptOverrides = { ...currentModeOverlay.promptOverrides }
  if (nextEffective === defaultEffective) {
    delete nextPromptOverrides[identifier]
  } else {
    nextPromptOverrides[identifier] = nextEffective
  }

  return {
    ...bundle,
    [mode]: {
      ...currentModeOverlay,
      promptOverrides: nextPromptOverrides,
      updatedAt: Date.now(),
    },
  }
}

export function toggleRegexInOverlay(
  preset: PresetDefinition,
  bundle: PresetOverlayBundle,
  mode: OverlayProfile,
  scriptId: string,
): PresetOverlayBundle {
  const script = preset.regexScripts.find((s) => s.id === scriptId)
  if (!script) return bundle

  const currentModeOverlay = bundle[mode] ?? createEmptyOverlay(mode)
  const resolved = resolveEffectiveRegexRow(script, currentModeOverlay)
  const nextEffective = !resolved.effectiveEnabled

  const nextRegexOverrides = { ...currentModeOverlay.regexOverrides }
  if (nextEffective === resolved.baseEnabled) {
    delete nextRegexOverrides[scriptId]
  } else {
    nextRegexOverrides[scriptId] = nextEffective
  }

  return {
    ...bundle,
    [mode]: {
      ...currentModeOverlay,
      regexOverrides: nextRegexOverrides,
      updatedAt: Date.now(),
    },
  }
}

/**
 * Pure helper toggling a Worldbook switch option.
 * In `exclusive` groups, enabling an option automatically disables sibling options.
 */
export function toggleWorldbookGroupOption(
  groups: readonly WorldbookSwitchGroup[],
  groupId: string,
  optionUid: string | number,
): readonly WorldbookSwitchGroup[] {
  return groups.map((group) => {
    if (group.id !== groupId) return group

    if (group.kind === "exclusive") {
      return {
        ...group,
        options: group.options.map((opt) => ({
          ...opt,
          enabled: opt.uid === optionUid,
        })),
      }
    }

    return {
      ...group,
      options: group.options.map((opt) =>
        opt.uid === optionUid ? { ...opt, enabled: !opt.enabled } : opt,
      ),
    }
  })
}

export function toggleStyleSectionInOverlay(
  bundle: PresetOverlayBundle,
  mode: OverlayProfile,
  sectionId: string,
  nextEnabled: boolean,
): PresetOverlayBundle {
  const currentModeOverlay = bundle[mode] ?? createEmptyOverlay(mode)
  const nextStyleOverrides = {
    ...(currentModeOverlay.styleSectionOverrides ?? {}),
    [sectionId]: nextEnabled,
  }
  return {
    ...bundle,
    [mode]: {
      ...currentModeOverlay,
      styleSectionOverrides: nextStyleOverrides,
      updatedAt: Date.now(),
    },
  }
}

export type SwitchOverlayChangeDetail =
  | { readonly kind: "prompt"; readonly mode: OverlayProfile; readonly identifier: string; readonly enabled: boolean }
  | { readonly kind: "regex"; readonly mode: OverlayProfile; readonly scriptId: string; readonly enabled: boolean }
  | { readonly kind: "style"; readonly mode: OverlayProfile; readonly sectionId: string; readonly enabled: boolean }
  | { readonly kind: "reset"; readonly mode: OverlayProfile }

export interface WorldbookChangeDetail {
  readonly groupId: string
  readonly optionUid: string | number
  readonly enabled: boolean
  readonly kind: "exclusive" | "multi"
}

export interface SwitchPanelSyncInput {
  readonly preset?: PresetDefinition
  readonly overlay?: Partial<PresetOverlayBundle>
  readonly activeOverlayMode?: OverlayProfile
  readonly worldbookGroups?: readonly WorldbookSwitchGroup[]
  readonly styleSections?: readonly StyleGuideSectionItem[]
  readonly availablePresets?: readonly PresetFileOption[]
  readonly hasGlobalDefault?: boolean
  readonly greetings?: readonly GreetingOption[]
  readonly selectedGreetingIndex?: number
}

export interface SwitchPanelControllerOptions {
  readonly preset: PresetDefinition
  readonly initialOverlay?: Partial<PresetOverlayBundle>
  readonly initialMode?: OverlayProfile
  readonly initialWorldbookGroups?: readonly WorldbookSwitchGroup[]
  readonly initialStyleSections?: readonly StyleGuideSectionItem[]
  readonly initialAvailablePresets?: readonly PresetFileOption[]
  readonly initialHasGlobalDefault?: boolean
  readonly initialGreetings?: readonly GreetingOption[]
  readonly initialGreetingIndex?: number
  readonly pageSize?: number
  readonly initialLocale?: StoryLocale
  readonly onOverlayChange?: (bundle: PresetOverlayBundle, detail?: SwitchOverlayChangeDetail) => void
  readonly onWorldbookChange?: (groups: readonly WorldbookSwitchGroup[], detail?: WorldbookChangeDetail) => void
  readonly onSelectGreeting?: (greeting: GreetingOption) => void
  readonly onConvertGreetingToSeed?: (payload: Chapter1SeedPayload) => void
  readonly onSaveAsGlobalDefault?: (bundle: PresetOverlayBundle, mode: OverlayProfile) => void
  readonly onResetDefaults?: (mode: OverlayProfile) => void
  readonly onSelectPreset?: (presetId: string) => void
  readonly onOpenStudio?: () => void
}

export interface SwitchPanelController {
  readonly locale: () => StoryLocale
  readonly preset: () => PresetDefinition
  readonly activeOverlayMode: () => OverlayProfile
  readonly subTab: () => SwitchSubTab
  readonly overlayBundle: () => PresetOverlayBundle
  readonly activeOverlay: () => ModeSwitchOverlay
  readonly searchQuery: () => string
  readonly categoryFilter: () => string
  readonly promptFilterMode: () => PromptFilterMode
  readonly allPromptRows: () => readonly EffectivePromptRow[]
  readonly filteredPromptRows: () => readonly EffectivePromptRow[]
  readonly pagedPromptRows: () => readonly EffectivePromptRow[]
  readonly pageIndex: () => number
  readonly totalPages: () => number
  readonly regexRows: () => readonly EffectiveRegexRow[]
  readonly styleSections: () => readonly StyleGuideSectionItem[]
  readonly availablePresets: () => readonly PresetFileOption[]
  readonly hasGlobalDefault: () => boolean
  readonly canOpenStudio: () => boolean
  readonly worldbookGroups: () => readonly WorldbookSwitchGroup[]
  readonly greetingOptions: () => readonly GreetingOption[]
  readonly greetings: () => readonly RenderedGreetingItem[]
  readonly selectedGreetingIndex: () => number
  readonly busyAction: () => string | null
  readonly actionError: () => string | null
  readonly stats: () => {
    readonly totalPrompts: number
    readonly enabledPrompts: number
    readonly overriddenPrompts: number
    readonly autoDisabledInWrite: number
    readonly totalRegex: number
    readonly enabledRegex: number
    readonly overriddenRegex: number
    readonly totalStyleSections: number
    readonly enabledStyleSections: number
    readonly totalWorldbookGroups: number
    readonly enabledWorldbookGroups: number
    readonly totalWorldbookOptions: number
    readonly enabledWorldbookOptions: number
  }
  readonly setLocale: (locale: StoryLocale) => void
  readonly syncState: (input: SwitchPanelSyncInput) => void
  readonly setActionState: (state: { readonly busy?: string | null; readonly error?: string | null }) => void
  readonly setActiveOverlayMode: (mode: OverlayProfile) => void
  readonly cycleOverlayMode: (delta?: 1 | -1) => OverlayProfile
  readonly setSubTab: (tab: SwitchSubTab) => void
  readonly cycleSubTab: (delta?: 1 | -1) => SwitchSubTab
  readonly setSearchQuery: (query: string) => void
  readonly setCategoryFilter: (category: string) => void
  readonly setPromptFilterMode: (filter: PromptFilterMode) => void
  readonly setPageIndex: (page: number) => void
  readonly nextPage: () => void
  readonly prevPage: () => void
  readonly togglePrompt: (identifier: string) => void
  readonly toggleRegex: (scriptId: string) => void
  readonly toggleStyleSection: (sectionId: string) => void
  readonly resetModeOverlay: (mode?: OverlayProfile) => void
  readonly saveAsGlobalDefault: (mode?: OverlayProfile) => void
  readonly selectPreset: (presetId: string) => void
  readonly openStudio: () => void
  readonly exportOverlayJson: () => string
  readonly toggleWorldbookOption: (groupId: string, optionUid: string | number) => void
  readonly selectGreeting: (index: number) => void
  readonly nextGreeting: () => void
  readonly prevGreeting: () => void
  readonly convertSelectedGreetingToChapter1Seed: () => Chapter1SeedPayload | null
  readonly convertGreetingToSeed: () => Chapter1SeedPayload | null
}

export function createSwitchPanelController(options: SwitchPanelControllerOptions): SwitchPanelController {
  const pageSize = Math.max(5, options.pageSize ?? 16)

  const [locale, setLocale] = createSignal<StoryLocale>(options.initialLocale ?? "en")
  const [preset, setPreset] = createSignal<PresetDefinition>(options.preset)
  const [activeOverlayMode, setActiveOverlayModeSignal] = createSignal<OverlayProfile>(options.initialMode ?? "tavern")
  const [subTab, setSubTab] = createSignal<SwitchSubTab>("prompts")
  const [overlayBundle, setOverlayBundle] = createSignal<PresetOverlayBundle>(
    createInitialOverlayBundle(options.preset, options.initialOverlay),
  )
  const [searchQuery, setSearchQuerySignal] = createSignal("")
  const [categoryFilter, setCategoryFilterSignal] = createSignal("all")
  const [promptFilterMode, setPromptFilterModeSignal] = createSignal<PromptFilterMode>("all")
  const [pageIndex, setPageIndexSignal] = createSignal(0)
  const [worldbookGroups, setWorldbookGroups] = createSignal<readonly WorldbookSwitchGroup[]>(
    options.initialWorldbookGroups ?? [],
  )
  const [styleSectionsRaw, setStyleSectionsRaw] = createSignal<readonly StyleGuideSectionItem[]>(
    options.initialStyleSections ?? [],
  )
  const [availablePresets, setAvailablePresets] = createSignal<readonly PresetFileOption[]>(
    options.initialAvailablePresets ?? [],
  )
  const [hasGlobalDefault, setHasGlobalDefault] = createSignal<boolean>(options.initialHasGlobalDefault ?? false)
  const [greetingOptions, setGreetingOptions] = createSignal<readonly GreetingOption[]>(options.initialGreetings ?? [])
  const [selectedGreetingIndex, setSelectedGreetingIndex] = createSignal<number>(
    Math.max(0, Math.min(options.initialGreetingIndex ?? 0, Math.max(0, (options.initialGreetings?.length ?? 1) - 1))),
  )
  const [busyAction, setBusyAction] = createSignal<string | null>(null)
  const [actionError, setActionError] = createSignal<string | null>(null)

  const activeOverlay = createMemo(() => {
    const mode = activeOverlayMode()
    return overlayBundle()[mode] ?? createEmptyOverlay(mode)
  })

  const styleSections = createMemo<readonly StyleGuideSectionItem[]>(() => {
    const overrides = activeOverlay().styleSectionOverrides ?? {}
    return styleSectionsRaw().map((sec) => ({
      ...sec,
      enabled: Object.prototype.hasOwnProperty.call(overrides, sec.id) ? Boolean(overrides[sec.id]) : sec.enabled,
    }))
  })

  const allPromptRows = createMemo(() => {
    const mode = activeOverlayMode()
    const overlay = activeOverlay()
    const currentLocale = locale()
    return preset().prompts.map((block) => resolveEffectivePromptRow(block, mode, overlay, currentLocale))
  })

  const filteredPromptRows = createMemo(() => {
    const query = searchQuery().trim().toLowerCase()
    const cat = categoryFilter()
    const filter = promptFilterMode()

    return allPromptRows().filter((row) => {
      if (cat !== "all" && row.category !== cat) return false
      if (filter === "enabled" && !row.effectiveEnabled) return false
      if (filter === "overridden" && !row.hasOverride) return false
      if (filter === "rp_conflict" && row.rpConflictReason === null) return false
      if (query) {
        const hay = `${row.block.identifier} ${row.block.name} ${row.category} ${row.rpConflictReason ?? ""}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })
  })

  const totalPages = createMemo(() => Math.max(1, Math.ceil(filteredPromptRows().length / pageSize)))

  const pagedPromptRows = createMemo(() => {
    const clampedPage = Math.max(0, Math.min(pageIndex(), totalPages() - 1))
    const start = clampedPage * pageSize
    return filteredPromptRows().slice(start, start + pageSize)
  })

  const regexRows = createMemo(() => {
    const query = searchQuery().trim().toLowerCase()
    const overlay = activeOverlay()
    return preset()
      .regexScripts.map((script) => resolveEffectiveRegexRow(script, overlay))
      .filter((row) => {
        if (!query) return true
        return `${row.script.id} ${row.script.scriptName} ${row.script.findRegex}`.toLowerCase().includes(query)
      })
  })

  const greetings = createMemo<readonly RenderedGreetingItem[]>(() => {
    const activeIdx = selectedGreetingIndex()
    const currentLocale = locale()
    return greetingOptions().map((option, idx) => {
      const degraded = degradeRichTextForTerminal(option.rawText, {
        mode: "write",
        includeFoldMarkers: false,
        locale: currentLocale,
      })
      const preview = degradeValuePreview(option.rawText, 96, currentLocale).preview
      return {
        option,
        preview: preview || tr(currentLocale, "(Empty greeting)", "(空开场白)"),
        cleanProse: degraded.text,
        foldedBlocks: degraded.foldedBlocks,
        isSelected: idx === activeIdx,
      }
    })
  })

  const stats = createMemo(() => {
    const prompts = allPromptRows()
    const regexes = preset().regexScripts.map((s) => resolveEffectiveRegexRow(s, activeOverlay()))
    const styles = styleSections()
    const wbGroups = worldbookGroups()
    const wbOptions = wbGroups.flatMap((g) => g.options)
    return {
      totalPrompts: prompts.length,
      enabledPrompts: prompts.filter((r) => r.effectiveEnabled).length,
      overriddenPrompts: prompts.filter((r) => r.hasOverride).length,
      autoDisabledInWrite: prompts.filter((r) => r.autoDisabledInWrite && !r.effectiveEnabled).length,
      totalRegex: regexes.length,
      enabledRegex: regexes.filter((r) => r.effectiveEnabled).length,
      overriddenRegex: regexes.filter((r) => r.hasOverride).length,
      totalStyleSections: styles.length,
      enabledStyleSections: styles.filter((s) => s.enabled).length,
      totalWorldbookGroups: wbGroups.length,
      enabledWorldbookGroups: wbGroups.filter((g) => g.options.some((o) => o.enabled)).length,
      totalWorldbookOptions: wbOptions.length,
      enabledWorldbookOptions: wbOptions.filter((o) => o.enabled).length,
    }
  })

  const setActiveOverlayMode = (mode: OverlayProfile) => {
    setActiveOverlayModeSignal(mode)
    setPageIndexSignal(0)
  }

  const cycleOverlayMode = (delta: 1 | -1 = 1): OverlayProfile => {
    const idx = OVERLAY_PROFILE_ORDER.indexOf(activeOverlayMode())
    const next = OVERLAY_PROFILE_ORDER[(idx + delta + OVERLAY_PROFILE_ORDER.length) % OVERLAY_PROFILE_ORDER.length]
    setActiveOverlayMode(next)
    return next
  }

  const cycleSubTab = (delta: 1 | -1 = 1): SwitchSubTab => {
    const idx = SWITCH_SUB_TAB_ORDER.indexOf(subTab())
    const next = SWITCH_SUB_TAB_ORDER[(idx + delta + SWITCH_SUB_TAB_ORDER.length) % SWITCH_SUB_TAB_ORDER.length]
    setSubTab(next)
    return next
  }

  const setSearchQuery = (query: string) => {
    setSearchQuerySignal(query)
    setPageIndexSignal(0)
  }

  const setCategoryFilter = (category: string) => {
    setCategoryFilterSignal(category)
    setPageIndexSignal(0)
  }

  const setPromptFilterMode = (filter: PromptFilterMode) => {
    setPromptFilterModeSignal(filter)
    setPageIndexSignal(0)
  }

  const setPageIndex = (page: number) => {
    setPageIndexSignal(Math.max(0, Math.min(page, totalPages() - 1)))
  }

  const nextPage = () => setPageIndex(pageIndex() + 1)
  const prevPage = () => setPageIndex(pageIndex() - 1)

  const syncState = (input: SwitchPanelSyncInput) => {
    batch(() => {
      const nextPreset = input.preset ?? preset()
      if (input.preset !== undefined) {
        setPreset(input.preset)
      }
      if (input.overlay !== undefined) {
        const current = overlayBundle()
        setOverlayBundle(
          createInitialOverlayBundle(nextPreset, {
            plan: input.overlay.plan ?? current.plan,
            write: input.overlay.write ?? current.write,
            tavern: input.overlay.tavern ?? current.tavern,
            build: input.overlay.build ?? current.build,
          }),
        )
      } else if (input.preset !== undefined) {
        const current = overlayBundle()
        setOverlayBundle({
          ...current,
          presetId: input.preset.id,
          presetName: input.preset.name,
        })
      }
      if (input.activeOverlayMode !== undefined) {
        setActiveOverlayModeSignal(input.activeOverlayMode)
      }
      if (input.worldbookGroups !== undefined) {
        setWorldbookGroups(input.worldbookGroups)
      }
      if (input.styleSections !== undefined) {
        setStyleSectionsRaw(input.styleSections)
      }
      if (input.availablePresets !== undefined) {
        setAvailablePresets(input.availablePresets)
      }
      if (input.hasGlobalDefault !== undefined) {
        setHasGlobalDefault(input.hasGlobalDefault)
      }
      if (input.greetings !== undefined) {
        setGreetingOptions(input.greetings)
        const maxIdx = Math.max(0, input.greetings.length - 1)
        if (selectedGreetingIndex() > maxIdx) {
          setSelectedGreetingIndex(maxIdx)
        }
      }
      if (input.selectedGreetingIndex !== undefined) {
        const listLen = input.greetings?.length ?? greetingOptions().length
        const clamped = Math.max(0, Math.min(input.selectedGreetingIndex, Math.max(0, listLen - 1)))
        setSelectedGreetingIndex(clamped)
      }
    })
  }

  const setActionState = (state: { readonly busy?: string | null; readonly error?: string | null }) => {
    batch(() => {
      if ("busy" in state) setBusyAction(state.busy ?? null)
      if ("error" in state) setActionError(state.error ?? null)
    })
  }

  const togglePrompt = (identifier: string) => {
    const mode = activeOverlayMode()
    const next = togglePromptInOverlay(preset(), overlayBundle(), mode, identifier)
    setOverlayBundle(next)
    const block = preset().prompts.find((p) => p.identifier === identifier)
    const resolved = block ? resolveEffectivePromptRow(block, mode, next[mode] ?? createEmptyOverlay(mode)) : undefined
    options.onOverlayChange?.(
      next,
      resolved ? { kind: "prompt", mode, identifier, enabled: resolved.effectiveEnabled } : undefined,
    )
  }

  const toggleRegex = (scriptId: string) => {
    const mode = activeOverlayMode()
    const next = toggleRegexInOverlay(preset(), overlayBundle(), mode, scriptId)
    setOverlayBundle(next)
    const script = preset().regexScripts.find((s) => s.id === scriptId)
    const resolved = script ? resolveEffectiveRegexRow(script, next[mode] ?? createEmptyOverlay(mode)) : undefined
    options.onOverlayChange?.(
      next,
      resolved ? { kind: "regex", mode, scriptId, enabled: resolved.effectiveEnabled } : undefined,
    )
  }

  const toggleStyleSection = (sectionId: string) => {
    const mode = activeOverlayMode()
    const currentItem = styleSections().find((s) => s.id === sectionId)
    if (!currentItem) return
    const nextEnabled = !currentItem.enabled
    setStyleSectionsRaw((prev) => prev.map((s) => (s.id === sectionId ? { ...s, enabled: nextEnabled } : s)))
    const next = toggleStyleSectionInOverlay(overlayBundle(), mode, sectionId, nextEnabled)
    setOverlayBundle(next)
    options.onOverlayChange?.(next, { kind: "style", mode, sectionId, enabled: nextEnabled })
  }

  const resetModeOverlay = (mode?: OverlayProfile) => {
    const targetMode = mode ?? activeOverlayMode()
    const next: PresetOverlayBundle = {
      ...overlayBundle(),
      [targetMode]: createEmptyOverlay(targetMode),
    }
    setOverlayBundle(next)
    if (options.onResetDefaults) {
      options.onResetDefaults(targetMode)
      return
    }
    options.onOverlayChange?.(next, { kind: "reset", mode: targetMode })
  }

  const saveAsGlobalDefault = (mode?: OverlayProfile) => {
    const targetMode = mode ?? activeOverlayMode()
    setHasGlobalDefault(true)
    options.onSaveAsGlobalDefault?.(overlayBundle(), targetMode)
  }

  const selectPreset = (presetId: string) => {
    options.onSelectPreset?.(presetId)
  }

  const openStudio = () => {
    options.onOpenStudio?.()
  }

  const exportOverlayJson = () => JSON.stringify(overlayBundle(), null, 2)

  const toggleWorldbookOption = (groupId: string, optionUid: string | number) => {
    const next = toggleWorldbookGroupOption(worldbookGroups(), groupId, optionUid)
    setWorldbookGroups(next)
    const group = next.find((g) => g.id === groupId)
    const option = group?.options.find((o) => o.uid === optionUid)
    options.onWorldbookChange?.(
      next,
      group && option
        ? { groupId, optionUid, enabled: option.enabled, kind: group.kind }
        : undefined,
    )
  }

  const selectGreeting = (index: number) => {
    const list = greetingOptions()
    if (list.length === 0) return
    const clamped = Math.max(0, Math.min(index, list.length - 1))
    setSelectedGreetingIndex(clamped)
    options.onSelectGreeting?.(list[clamped])
  }

  const nextGreeting = () => selectGreeting(selectedGreetingIndex() + 1)
  const prevGreeting = () => selectGreeting(selectedGreetingIndex() - 1)

  const convertSelectedGreetingToChapter1Seed = (): Chapter1SeedPayload | null => {
    const item = greetings()[selectedGreetingIndex()]
    if (!item) return null

    const statusFields = item.foldedBlocks.flatMap((b) => b.fields ?? [])
    const payload: Chapter1SeedPayload = {
      greetingIndex: item.option.index,
      label: item.option.label,
      cleanSeedText: item.cleanProse,
      statusFields,
    }
    options.onConvertGreetingToSeed?.(payload)
    return payload
  }

  return {
    locale,
    preset,
    activeOverlayMode,
    subTab,
    overlayBundle,
    activeOverlay,
    searchQuery,
    categoryFilter,
    promptFilterMode,
    allPromptRows,
    filteredPromptRows,
    pagedPromptRows,
    pageIndex,
    totalPages,
    regexRows,
    styleSections,
    availablePresets,
    hasGlobalDefault,
    canOpenStudio: () => options.onOpenStudio !== undefined,
    worldbookGroups,
    greetingOptions,
    greetings,
    selectedGreetingIndex,
    busyAction,
    actionError,
    stats,
    setLocale,
    syncState,
    setActionState,
    setActiveOverlayMode,
    cycleOverlayMode,
    setSubTab,
    cycleSubTab,
    setSearchQuery,
    setCategoryFilter,
    setPromptFilterMode,
    setPageIndex,
    nextPage,
    prevPage,
    togglePrompt,
    toggleRegex,
    toggleStyleSection,
    resetModeOverlay,
    saveAsGlobalDefault,
    selectPreset,
    openStudio,
    exportOverlayJson,
    toggleWorldbookOption,
    selectGreeting,
    nextGreeting,
    prevGreeting,
    convertSelectedGreetingToChapter1Seed,
    convertGreetingToSeed: convertSelectedGreetingToChapter1Seed,
  }
}
