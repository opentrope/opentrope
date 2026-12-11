/**
 * OpenTrope Tavern Compatibility Engine — Chat Completion Preset Parser & Overlay
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Chat Completion Preset parsing, `prompt_order` resolution (preferring
 * `character_id: 100001`), and sampling parameter extraction are adapted for
 * compatibility with SillyTavern's OpenAI PromptManager (AGPL-3.0).
 */

import type {
  ChatCompletionPreset,
  ChatRole,
  PresetOverlay,
  PresetPrompt,
  PresetPromptOrderGroup,
  PresetSamplingParams,
  ResolvedPresetPrompt,
} from "../types.ts"

export const DEFAULT_PROMPT_ORDER_CHARACTER_ID = 100001

export const KNOWN_MARKER_IDENTIFIERS = new Set([
  "personaDescription",
  "worldInfoBefore",
  "charDescription",
  "charPersonality",
  "scenario",
  "worldInfoAfter",
  "dialogueExamples",
  "chatHistory",
])

/**
 * Parse a SillyTavern Chat Completion Preset from JSON string or plain object,
 * preserving all prompts, prompt_order groups, sampling parameters, and
 * `extensions.regex_scripts` losslessly.
 */
export function parsePreset(
  raw: string | Record<string, unknown>,
): ChatCompletionPreset {
  const parsed =
    typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid preset payload: expected JSON object")
  }

  const obj = parsed as Record<string, unknown>
  const prompts: PresetPrompt[] = Array.isArray(obj.prompts)
    ? obj.prompts
        .filter(
          (p): p is Record<string, unknown> =>
            Boolean(p && typeof p === "object"),
        )
        .map((p) => ({
          ...p,
          identifier: String(p.identifier ?? ""),
          name: typeof p.name === "string" ? p.name : String(p.identifier ?? ""),
          role:
            p.role === "system" || p.role === "user" || p.role === "assistant"
              ? p.role
              : null,
          content: typeof p.content === "string" ? p.content : "",
          marker: typeof p.marker === "boolean" ? p.marker : undefined,
          system_prompt:
            typeof p.system_prompt === "boolean" ? p.system_prompt : undefined,
          enabled: typeof p.enabled === "boolean" ? p.enabled : undefined,
          injection_position:
            typeof p.injection_position === "number"
              ? p.injection_position
              : null,
          injection_depth:
            typeof p.injection_depth === "number" ? p.injection_depth : null,
          injection_order:
            typeof p.injection_order === "number" ? p.injection_order : null,
        }))
    : []

  const promptOrder: PresetPromptOrderGroup[] = Array.isArray(obj.prompt_order)
    ? obj.prompt_order
        .filter(
          (g): g is Record<string, unknown> =>
            Boolean(g && typeof g === "object" && Array.isArray(g.order)),
        )
        .map((g) => ({
          character_id:
            typeof g.character_id === "number" ? g.character_id : 100000,
          order: (g.order as Array<Record<string, unknown>>)
            .filter((item) => Boolean(item && typeof item === "object"))
            .map((item) => ({
              identifier: String(item.identifier ?? ""),
              enabled: Boolean(item.enabled),
            })),
        }))
    : []

  return {
    ...obj,
    prompts,
    prompt_order: promptOrder,
    extensions:
      obj.extensions && typeof obj.extensions === "object" && !Array.isArray(obj.extensions)
        ? { ...(obj.extensions as ChatCompletionPreset["extensions"]) }
        : {},
  }
}

/**
 * Extract sampling & generation parameters from a preset, optionally applying
 * non-destructive Overlay overrides.
 */
export function extractSamplingParams(
  preset: ChatCompletionPreset,
  overlay?: PresetOverlay,
): PresetSamplingParams {
  const base: PresetSamplingParams = {
    temperature:
      typeof preset.temperature === "number" ? preset.temperature : undefined,
    top_p: typeof preset.top_p === "number" ? preset.top_p : undefined,
    top_k: typeof preset.top_k === "number" ? preset.top_k : undefined,
    min_p: typeof preset.min_p === "number" ? preset.min_p : undefined,
    frequency_penalty:
      typeof preset.frequency_penalty === "number"
        ? preset.frequency_penalty
        : undefined,
    presence_penalty:
      typeof preset.presence_penalty === "number"
        ? preset.presence_penalty
        : undefined,
    repetition_penalty:
      typeof preset.repetition_penalty === "number"
        ? preset.repetition_penalty
        : undefined,
    openai_max_context:
      typeof preset.openai_max_context === "number"
        ? preset.openai_max_context
        : undefined,
    openai_max_tokens:
      typeof preset.openai_max_tokens === "number"
        ? preset.openai_max_tokens
        : undefined,
    squash_system_messages: Boolean(preset.squash_system_messages),
    function_calling: Boolean(preset.function_calling),
    continue_prefill:
      typeof preset.continue_prefill === "boolean"
        ? preset.continue_prefill
        : undefined,
    continue_postfix:
      typeof preset.continue_postfix === "string"
        ? preset.continue_postfix
        : undefined,
    show_thoughts:
      typeof preset.show_thoughts === "boolean"
        ? preset.show_thoughts
        : undefined,
    reasoning_effort:
      typeof preset.reasoning_effort === "string"
        ? preset.reasoning_effort
        : undefined,
    stream_openai:
      typeof preset.stream_openai === "boolean"
        ? preset.stream_openai
        : undefined,
    names_behavior:
      typeof preset.names_behavior === "number"
        ? preset.names_behavior
        : undefined,
    wrap_in_quotes:
      typeof preset.wrap_in_quotes === "boolean"
        ? preset.wrap_in_quotes
        : undefined,
  }

  if (!overlay?.samplingOverrides) {
    return base
  }

  return {
    ...base,
    ...overlay.samplingOverrides,
  }
}

/**
 * Select the active `prompt_order` group, preferring `character_id: 100001`
 * (SillyTavern's Chat Completion default order), falling back to the richest
 * order group if 100001 is absent.
 */
export function selectPromptOrderGroup(
  preset: ChatCompletionPreset,
  preferredCharacterId = DEFAULT_PROMPT_ORDER_CHARACTER_ID,
): PresetPromptOrderGroup | null {
  const groups = preset.prompt_order ?? []
  if (groups.length === 0) return null

  const exact = groups.find((g) => g.character_id === preferredCharacterId)
  if (exact) return exact

  // Fallback to the group with the most entries (usually 100001 or custom preset order)
  return [...groups].sort((a, b) => b.order.length - a.order.length)[0] ?? null
}

function normalizePromptRole(prompt: PresetPrompt): ChatRole {
  if (prompt.role === "user" || prompt.role === "assistant") {
    return prompt.role
  }
  return "system"
}

/**
 * Resolve ordered preset prompts with non-destructive Overlay toggling.
 */
export function getOrderedPrompts(
  preset: ChatCompletionPreset,
  opts?: { characterId?: number; overlay?: PresetOverlay },
): ResolvedPresetPrompt[] {
  const promptMap = new Map<string, PresetPrompt>()
  for (const p of preset.prompts) {
    if (p.identifier) {
      promptMap.set(p.identifier, p)
    }
  }

  const group = selectPromptOrderGroup(
    preset,
    opts?.characterId ?? DEFAULT_PROMPT_ORDER_CHARACTER_ID,
  )
  const toggles = opts?.overlay?.toggles ?? {}

  const resolved: ResolvedPresetPrompt[] = []
  const seen = new Set<string>()

  if (group) {
    for (const item of group.order) {
      const prompt = promptMap.get(item.identifier)
      if (!prompt) continue
      seen.add(item.identifier)
      const hasOverride = Object.prototype.hasOwnProperty.call(
        toggles,
        item.identifier,
      )
      const enabled = hasOverride ? Boolean(toggles[item.identifier]) : item.enabled

      resolved.push({
        prompt,
        identifier: item.identifier,
        enabled,
        overriddenByOverlay: hasOverride,
        injectionPosition: prompt.injection_position === 1 ? 1 : 0,
        injectionDepth:
          typeof prompt.injection_depth === "number"
            ? prompt.injection_depth
            : 4,
        injectionOrder:
          typeof prompt.injection_order === "number"
            ? prompt.injection_order
            : 100,
        role: normalizePromptRole(prompt),
      })
    }
  } else {
    // Fallback when preset lacks `prompt_order`: iterate `prompts` directly
    for (const prompt of preset.prompts) {
      const id = prompt.identifier
      if (!id || seen.has(id)) continue
      seen.add(id)
      const hasOverride = Object.prototype.hasOwnProperty.call(toggles, id)
      const enabled = hasOverride
        ? Boolean(toggles[id])
        : prompt.enabled !== false

      resolved.push({
        prompt,
        identifier: id,
        enabled,
        overriddenByOverlay: hasOverride,
        injectionPosition: prompt.injection_position === 1 ? 1 : 0,
        injectionDepth:
          typeof prompt.injection_depth === "number"
            ? prompt.injection_depth
            : 4,
        injectionOrder:
          typeof prompt.injection_order === "number"
            ? prompt.injection_order
            : 100,
        role: normalizePromptRole(prompt),
      })
    }
  }

  return resolved
}

// ---------------------------------------------------------------------------
// Non-Destructive Write/Plan Mode Overlay Builder (RP-Only Conflict Filtering)
// ---------------------------------------------------------------------------

interface RpConflictRule {
  reason: string
  namePattern: RegExp
  contentPattern: RegExp
}

const RP_ONLY_CONFLICT_RULES: RpConflictRule[] = [
  {
    reason: "rp_anti_impersonation",
    namePattern: /(防抢话|禁止抢话|禁抢|不替|anti[-_\s]?impersonat|no[-_\s]?godmod)/i,
    contentPattern:
      /(防抢话|严禁替\s*\{\{user\}\}|禁止代替\s*\{\{user\}\}|不要替\s*\{\{user\}\}|不可代写\s*\{\{user\}\}|禁止控制玩家|do not speak for\s*\{\{user\}\}|never (?:act|speak|decide) for\s*\{\{user\}\}|never impersonate\s*\{\{user\}\})/i,
  },
  {
    reason: "rp_forced_second_person",
    namePattern: /(第二人称|玩家视角|2nd\s*person|second\s*person)/i,
    contentPattern:
      /(必须使用第二人称|全程使用第二人称|以“你”称呼\s*\{\{user\}\}|强制使用“你”|always write in second person|strictly use second[- ]person pov)/i,
  },
  {
    reason: "rp_interactive_choices",
    namePattern: /(选项|互动按钮|行动建议|玩家选择|choice\s*button|action\s*option)/i,
    contentPattern:
      /(提供\s*[2-9三四]\s*个?(?:行动)?选项|结尾附带.*选项|生成互动按钮|输出可供(?:玩家|用户)选择的|provide\s+\d+\s+(?:action\s+)?choices|interactive\s+choice\s+buttons)/i,
  },
  {
    reason: "rp_frontend_html_script",
    namePattern: /(前端|html状态栏|美化界面|小剧场卡片|iframe|script\s*widget)/i,
    contentPattern:
      /(<script\b[^>]*>|<iframe\b[^>]*>|渲染前端\s*HTML|生成交互式\s*HTML\s*界面|输出\s*HTML\s*状态栏卡片|render an? interactive html)/i,
  },
]

function detectRpOnlyReason(prompt: PresetPrompt): string | null {
  if (prompt.marker || KNOWN_MARKER_IDENTIFIERS.has(prompt.identifier)) {
    return null
  }
  const name = prompt.name ?? ""
  const content = prompt.content ?? ""

  for (const rule of RP_ONLY_CONFLICT_RULES) {
    if (rule.namePattern.test(name) || rule.contentPattern.test(content)) {
      return rule.reason
    }
  }
  return null
}

/**
 * Build a non-destructive `write` or `plan` mode Overlay for a Preset without
 * mutating the source Preset JSON. Automatically disables enabled RP-only
 * conflict blocks (anti-impersonation / `防抢话`, forced 2nd-person POV,
 * multi-choice player buttons, frontend `<script>` HTML widgets).
 */
export function createWriteModeOverlay(
  preset: ChatCompletionPreset,
  customOverrides: Record<string, boolean> = {},
  mode: "write" | "plan" = "write",
): PresetOverlay {
  const ordered = getOrderedPrompts(preset)
  const toggles: Record<string, boolean> = {}
  const disabledReasons: Record<string, string> = {}

  for (const item of ordered) {
    if (!item.enabled) continue
    const reason = detectRpOnlyReason(item.prompt)
    if (reason) {
      toggles[item.identifier] = false
      disabledReasons[item.identifier] = reason
    }
  }

  for (const [id, val] of Object.entries(customOverrides)) {
    toggles[id] = val
    if (val) {
      delete disabledReasons[id]
    }
  }

  return {
    mode,
    toggles,
    disabledReasons,
  }
}

/**
 * Return a non-destructive cloned Preset with Overlay toggles & sampling
 * overrides materialized (original `preset` is never mutated).
 */
export function applyPresetOverlay(
  preset: ChatCompletionPreset,
  overlay: PresetOverlay,
): ChatCompletionPreset {
  const clone = structuredClone(preset)
  if (overlay.samplingOverrides) {
    Object.assign(clone, overlay.samplingOverrides)
  }
  for (const group of clone.prompt_order) {
    for (const item of group.order) {
      if (Object.prototype.hasOwnProperty.call(overlay.toggles, item.identifier)) {
        item.enabled = Boolean(overlay.toggles[item.identifier])
      }
    }
  }
  return clone
}
