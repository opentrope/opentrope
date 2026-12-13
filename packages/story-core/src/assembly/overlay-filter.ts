/**
 * @opentrope/story-core — Non-Destructive Dual-Mode Preset Overlay Filter
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Computes a non-destructive `tavern` vs `write` (`plan`/`write`) overlay view
 * over any SillyTavern Chat Completion Preset JSON without mutating the source
 * object. In `write`/`plan` mode, automatically disables RP-only preset blocks:
 *   1. Forced 2nd-person `{{user}}` POV enforcement
 *   2. Anti-impersonation / `防抢话` rules
 *   3. Interactive 4-choice / action-option buttons
 *   4. Frontend `<script>` / HTML / CSS / iframe status UI generation blocks
 */

import type {
  AllStoryModes,
  OverlayFilterCategory,
  PresetOrderItem,
  PresetOverlayConfig,
  PresetPromptEntry,
  PresetRegexScript,
  TavernPresetDocument,
} from "../types.ts"

export interface FilteredBlockMatch {
  identifier: string
  name: string
  categories: OverlayFilterCategory[]
  matchedSignals: string[]
}

export interface OverlayResolutionResult {
  mode: AllStoryModes
  /**
   * Deep-cloned preset document with updated prompt_order & prompt enabled flags.
   * The input preset document is NEVER mutated.
   */
  effectivePreset: TavernPresetDocument
  orderedActivePrompts: PresetPromptEntry[]
  effectiveRegexScripts: PresetRegexScript[]
  disabledByOverlay: FilteredBlockMatch[]
  manuallyDisabled: string[]
  manuallyEnabled: string[]
  totalOrderedCount: number
  activeCount: number
}

interface CategoryRule {
  category: OverlayFilterCategory
  patterns: Array<{ label: string; regex: RegExp }>
}

const DEFAULT_WRITE_MODE_CATEGORIES: readonly OverlayFilterCategory[] = [
  "forced_second_person_pov",
  "anti_impersonation",
  "interactive_choice_buttons",
  "frontend_script_ui",
]

const CATEGORY_DETECTOR_RULES: readonly CategoryRule[] = [
  {
    category: "forced_second_person_pov",
    patterns: [
      { label: "zh:强制第二人称", regex: /强制第二人称|始终使用第二人称|必须用第二人称/i },
      { label: "zh:以你称呼user", regex: /以[“"「]?你[”"」]?称呼\s*\{\{user\}\}|称呼\s*\{\{user\}\}\s*为[“"「]?你[”"」]?/i },
      { label: "zh:第二人称视角", regex: /第二人称\s*(?:POV|视角|叙事)/i },
      { label: "en:second-person-pov", regex: /\b(?:always|must|force|strictly)\b.{0,30}\b(?:second[\s-]?person|2nd[\s-]?person)\b/i },
      { label: "en:address-user-as-you", regex: /\baddress\s+\{\{user\}\}\s+as\s+["']?you["']?/i },
    ],
  },
  {
    category: "anti_impersonation",
    patterns: [
      { label: "zh:防抢话", regex: /防抢话|严禁抢话|禁止抢话|不要抢话/i },
      { label: "zh:禁止扮演user", regex: /禁止(?:扮演|代替|替|操控|描写)\s*\{\{user\}\}/i },
      { label: "zh:不要替用户说话", regex: /(?:不要|严禁|切勿)(?:替|代)(?:用户|玩家|\{\{user\}\})(?:说话|行动|决策|发言)/i },
      { label: "en:no-impersonate", regex: /\b(?:never|do not|don't|forbid)\b.{0,30}\b(?:impersonate|speak for|act for|godmod(?:e|ing)|control)\b.{0,25}(?:\{\{user\}\}|user|player)/i },
      { label: "en:anti-impersonation", regex: /\banti[\s-]?impersonat(?:ion|e)\b/i },
    ],
  },
  {
    category: "interactive_choice_buttons",
    patterns: [
      { label: "zh:四个选项", regex: /(?:提供|给出|生成|附上)\s*(?:[3-6]|三|四|五)\s*个(?:行动|互动|回复|剧情)?选项/i },
      { label: "zh:选项按钮", regex: /(?:行动选项|互动选项|选项按钮|分支选项|回复选项)/i },
      { label: "tag:options-block", regex: /<(?:options|choices|action_choices|buttons)\b/i },
      { label: "en:choice-buttons", regex: /\b(?:present|provide|generate|offer)\s+(?:3|4|four|three)\s+(?:action\s+)?(?:choices|options|buttons)\b/i },
    ],
  },
  {
    category: "frontend_script_ui",
    patterns: [
      { label: "tag:script", regex: /<script\b/i },
      { label: "tag:iframe", regex: /<iframe\b/i },
      { label: "zh:前端状态栏", regex: /(?:前端美化|前端状态栏|HTML\s*状态栏|CSS\s*样式卡片|渲染前端|输出\s*HTML\s*面板)/i },
      { label: "en:frontend-html-widget", regex: /\b(?:render|output|embed)\s+(?:an?\s+)?(?:html|css|javascript|interactive)\s+(?:status\s*(?:bar|panel|card)|widget|ui)\b/i },
      { label: "helper:tavern-helper-ui", regex: /tavern_helper|ST\.render|TH\.render|postMessage\s*\(/i },
    ],
  },
]

function detectCategories(
  entry: PresetPromptEntry,
  activeCategories: ReadonlySet<OverlayFilterCategory>,
): { categories: OverlayFilterCategory[]; signals: string[] } {
  // Never strip core structural placeholder markers (chatHistory, worldInfoBefore, etc.)
  if (entry.marker) {
    return { categories: [], signals: [] }
  }

  const haystack = `${entry.identifier ?? ""}\n${entry.name ?? ""}\n${entry.content ?? ""}`
  const matchedCategories: OverlayFilterCategory[] = []
  const matchedSignals: string[] = []

  for (const rule of CATEGORY_DETECTOR_RULES) {
    if (!activeCategories.has(rule.category)) continue
    let hitCategory = false
    for (const pattern of rule.patterns) {
      if (pattern.regex.test(haystack)) {
        hitCategory = true
        matchedSignals.push(pattern.label)
      }
    }
    if (hitCategory) {
      matchedCategories.push(rule.category)
    }
  }

  return { categories: matchedCategories, signals: matchedSignals }
}

function selectOrderList(preset: TavernPresetDocument, preferredCharacterId = 100001): PresetOrderItem[] {
  if (Array.isArray(preset.prompt_order) && preset.prompt_order.length > 0) {
    const preferred = preset.prompt_order.find((g) => g.character_id === preferredCharacterId)
    const chosen = preferred ?? preset.prompt_order[preset.prompt_order.length - 1]
    if (chosen && Array.isArray(chosen.order)) {
      return chosen.order.map((item) => ({
        identifier: item.identifier,
        enabled: Boolean(item.enabled),
      }))
    }
  }
  return preset.prompts.map((p) => ({
    identifier: p.identifier,
    enabled: p.enabled !== false,
  }))
}

export class DualModeOverlayFilter {
  /**
   * Applies a non-destructive mode overlay onto `sourcePreset`.
   * Guarantees `sourcePreset` and all nested objects remain untouched.
   */
  apply(
    sourcePreset: TavernPresetDocument,
    mode: AllStoryModes,
    config?: PresetOverlayConfig,
    preferredCharacterId = 100001,
  ): OverlayResolutionResult {
    const cloned: TavernPresetDocument = structuredClone(sourcePreset)
    const promptById = new Map<string, PresetPromptEntry>()
    for (const p of cloned.prompts) {
      promptById.set(p.identifier, p)
    }

    const baseOrder = selectOrderList(cloned, preferredCharacterId)
    const activeCategories = new Set<OverlayFilterCategory>(
      mode === "tavern"
        ? (config?.disableCategories ?? [])
        : (config?.disableCategories ?? DEFAULT_WRITE_MODE_CATEGORIES),
    )

    const promptOverrides = config?.promptOverrides ?? {}
    const forceEnable = new Set(config?.enableIdentifiers ?? [])
    const forceDisable = new Set(config?.disableIdentifiers ?? [])

    const disabledByOverlay: FilteredBlockMatch[] = []
    const manuallyDisabled: string[] = []
    const manuallyEnabled: string[] = []
    const orderedActivePrompts: PresetPromptEntry[] = []

    const nextOrder: PresetOrderItem[] = baseOrder.map((item) => {
      const entry = promptById.get(item.identifier)
      let effectiveEnabled = item.enabled

      if (forceDisable.has(item.identifier)) {
        if (effectiveEnabled) manuallyDisabled.push(item.identifier)
        effectiveEnabled = false
      } else if (forceEnable.has(item.identifier)) {
        if (!effectiveEnabled) manuallyEnabled.push(item.identifier)
        effectiveEnabled = true
      } else if (Object.hasOwn(promptOverrides, item.identifier)) {
        const nextFlag = Boolean(promptOverrides[item.identifier])
        if (effectiveEnabled && !nextFlag) manuallyDisabled.push(item.identifier)
        if (!effectiveEnabled && nextFlag) manuallyEnabled.push(item.identifier)
        effectiveEnabled = nextFlag
      } else if (effectiveEnabled && entry && activeCategories.size > 0) {
        const detection = detectCategories(entry, activeCategories)
        if (detection.categories.length > 0) {
          effectiveEnabled = false
          disabledByOverlay.push({
            identifier: entry.identifier,
            name: entry.name || entry.identifier,
            categories: detection.categories,
            matchedSignals: detection.signals,
          })
        }
      }

      if (entry) {
        entry.enabled = effectiveEnabled
        if (effectiveEnabled) {
          orderedActivePrompts.push(entry)
        }
      }

      return {
        identifier: item.identifier,
        enabled: effectiveEnabled,
      }
    })

    // Write back updated order into the cloned preset without altering sourcePreset
    if (Array.isArray(cloned.prompt_order) && cloned.prompt_order.length > 0) {
      const targetIdx = cloned.prompt_order.findIndex((g) => g.character_id === preferredCharacterId)
      const idx = targetIdx >= 0 ? targetIdx : cloned.prompt_order.length - 1
      cloned.prompt_order[idx] = {
        ...cloned.prompt_order[idx],
        order: nextOrder,
      }
    } else {
      cloned.prompt_order = [
        {
          character_id: preferredCharacterId,
          order: nextOrder,
        },
      ]
    }

    const regexOverrides = config?.regexOverrides ?? {}
    const effectiveRegexScripts: PresetRegexScript[] = (cloned.extensions?.regex_scripts ?? []).map((script, idx) => {
      const key = script.id || script.scriptName || `regex_${idx}`
      if (!Object.hasOwn(regexOverrides, key)) return { ...script }
      return {
        ...script,
        disabled: !regexOverrides[key],
      }
    })
    if (cloned.extensions?.regex_scripts) {
      cloned.extensions.regex_scripts = effectiveRegexScripts
    }

    return {
      mode,
      effectivePreset: cloned,
      orderedActivePrompts,
      effectiveRegexScripts,
      disabledByOverlay,
      manuallyDisabled,
      manuallyEnabled,
      totalOrderedCount: nextOrder.length,
      activeCount: orderedActivePrompts.length,
    }
  }
}

export const defaultOverlayFilter = new DualModeOverlayFilter()
