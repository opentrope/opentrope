// Thin OpenTrope story integration state helpers for @opencode/tui.
import fs from "node:fs"
import path from "node:path"
import { createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/tui/context"
import {
  DEFAULT_STORY_THEME,
  isStoryWorkspace,
  scanStoryWorkspace,
  tr,
  type GreetingOption,
  type PresetBindingSpec,
  type PresetDefinition,
  type PresetPromptBlock,
  type PresetRegexScript,
  type StoryBranchSummary,
  type StoryLocale,
  type StorySyncStatus,
  type StoryThemePalette,
  type StoryTreeEntry,
  type StoryWorkspaceSummary,
  type VariableTree,
  type WorldbookSwitchGroup,
} from "@opentrope/tui-story"

const STORY_PROSE_PATH_RE = /(?:^|[/\\])(?:设定|大纲|正文|追踪)(?:[/\\]|$)/

const [globalStoryModeOverride, setGlobalStoryModeOverride] = createSignal(false)
const [tuiLocaleExplicit, setTuiLocaleExplicitSignal] = createSignal(false)
const [storySyncStatusSignal, setStorySyncStatusSignal] = createSignal<StorySyncStatus>("idle")
const [storySyncErrorSignal, setStorySyncErrorSignal] = createSignal<string | null>(null)

export function getGlobalStoryModeOverride(): boolean {
  return globalStoryModeOverride()
}

export function setGlobalStoryModeOverrideValue(active: boolean): void {
  setGlobalStoryModeOverride(active)
}

export function isTuiLocaleExplicit(): boolean {
  return tuiLocaleExplicit()
}

export function setTuiLocaleExplicit(explicit: boolean): void {
  setTuiLocaleExplicitSignal(explicit)
}

export function getStorySyncStatus(): StorySyncStatus {
  return storySyncStatusSignal()
}

export function getStorySyncError(): string | null {
  return storySyncErrorSignal()
}

export function setStorySyncState(status: StorySyncStatus, error: string | null): void {
  setStorySyncStatusSignal(status)
  setStorySyncErrorSignal(error)
}

/**
 * Detects whether the active workspace is a story workspace where Shift+Tab should cycle
 * only story primary modes (`plan` / `write` / `tavern`) instead of `build`.
 */
export function isStoryWorkspaceForCycle(input: {
  readonly directory?: string | null
  readonly configDocuments?: readonly { readonly type: string; readonly info?: unknown }[]
}): boolean {
  if (extractOpenTropeConfig(input.configDocuments).defaultMode !== undefined) return true
  const dir = input.directory?.trim()
  if (!dir) return false
  if (isStoryWorkspace(dir)) return true
  return fs.existsSync(path.join(dir, "设定")) || fs.existsSync(path.join(dir, "追踪", "state.db"))
}

/**
 * Filters agents for Shift+Tab cycling: in story workspaces hides `build` from the cycle
 * while leaving `build` selectable through `/agents` and `/mode`.
 */
export function filterCycleAgents<T extends { readonly id: string }>(
  agents: readonly T[],
  storyWorkspace: boolean,
): readonly T[] {
  if (!storyWorkspace) return agents
  const hasStoryMode = agents.some((a) => a.id === "plan" || a.id === "write" || a.id === "tavern")
  if (!hasStoryMode) return agents
  const filtered = agents.filter((a) => a.id !== "build")
  return filtered.length > 0 ? filtered : agents
}

/**
 * Determines whether OpenTrope story UI should be active for the current session.
 * Stays false in normal coding workspaces unless explicitly toggled or running in write/tavern mode.
 */
export function isStorySessionActive(input: {
  readonly agentId?: string | null
  readonly directory?: string | null
  readonly hasOpenTropeConfig?: boolean
  readonly manualOverride?: boolean
}): boolean {
  if (input.manualOverride) return true
  if (input.agentId === "write" || input.agentId === "tavern") return true
  if (input.hasOpenTropeConfig) return true
  if (input.directory) {
    if (isStoryWorkspace(input.directory)) return true
    if (fs.existsSync(path.join(input.directory, "设定")) || fs.existsSync(path.join(input.directory, "追踪", "state.db"))) {
      return true
    }
  }
  return false
}

/**
 * Suppresses coding-only LSP diagnostics in story modes (plan/write/tavern inside story workspaces
 * or when editing story manuscript/setting files) without affecting normal coding sessions.
 */
export function shouldSuppressCodingDiagnostics(input: {
  readonly agentId?: string | null
  readonly filePath?: string | null
  readonly directory?: string | null
  readonly manualOverride?: boolean
}): boolean {
  const override = input.manualOverride ?? globalStoryModeOverride()
  if (override) return true
  if (input.agentId === "write" || input.agentId === "tavern") return true
  if (input.filePath && STORY_PROSE_PATH_RE.test(input.filePath)) return true
  if (input.agentId === "plan" && input.directory && isStoryWorkspace(input.directory)) return true
  return false
}

export function adaptHostThemeToStoryPalette(hostTheme: Context["theme"]): Partial<StoryThemePalette> {
  return {
    bgBase: hostTheme.background?.base ?? DEFAULT_STORY_THEME.bgBase,
    bgSurface: hostTheme.background?.raised?.base ?? DEFAULT_STORY_THEME.bgSurface,
    bgSelected: hostTheme.background?.raised?.high ?? DEFAULT_STORY_THEME.bgSelected,
    bgBadge: hostTheme.background?.raised?.high ?? DEFAULT_STORY_THEME.bgBadge,
    textPrimary: hostTheme.text?.base ?? DEFAULT_STORY_THEME.textPrimary,
    textMuted: hostTheme.text?.muted ?? DEFAULT_STORY_THEME.textMuted,
    diffAdded: hostTheme.text?.feedback?.success?.base ?? DEFAULT_STORY_THEME.diffAdded,
    diffModified: hostTheme.text?.feedback?.warning?.base ?? DEFAULT_STORY_THEME.diffModified,
    diffRemoved: hostTheme.text?.feedback?.error?.base ?? DEFAULT_STORY_THEME.diffRemoved,
    accentInfo: hostTheme.text?.feedback?.info?.base ?? DEFAULT_STORY_THEME.accentInfo,
  }
}

export interface HydratedStoryWorkspace {
  readonly directory: string
  readonly roots: readonly StoryTreeEntry[]
  readonly summary: StoryWorkspaceSummary
  readonly variables: VariableTree
  readonly branches: readonly StoryBranchSummary[]
  readonly preset?: PresetDefinition
  readonly worldbookGroups: readonly WorldbookSwitchGroup[]
  readonly greetings: readonly GreetingOption[]
}

function safeReadJson(filePath: string): unknown {
  try {
    if (!fs.existsSync(filePath)) return undefined
    return JSON.parse(fs.readFileSync(filePath, "utf8"))
  } catch {
    return undefined
  }
}

function parsePresetFromJson(fileName: string, raw: unknown): PresetDefinition | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const obj = raw as Record<string, unknown>
  const rawPrompts = Array.isArray(obj.prompts) ? obj.prompts : []
  const prompts: PresetPromptBlock[] = []
  for (const item of rawPrompts) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const identifier = typeof rec.identifier === "string" ? rec.identifier : ""
    if (!identifier) continue
    prompts.push({
      identifier,
      name: typeof rec.name === "string" && rec.name ? rec.name : identifier,
      role: rec.role === "user" || rec.role === "assistant" || rec.role === "system" ? rec.role : "system",
      content: typeof rec.content === "string" ? rec.content : "",
      enabled: rec.enabled !== false,
      marker: rec.marker === true,
      injectionPosition: typeof rec.injection_position === "number" ? rec.injection_position : undefined,
      injectionDepth: typeof rec.injection_depth === "number" ? rec.injection_depth : undefined,
      systemPrompt: rec.system_prompt === true,
    })
  }

  const ext = obj.extensions && typeof obj.extensions === "object" ? (obj.extensions as Record<string, unknown>) : undefined
  const rawRegex = Array.isArray(ext?.regex_scripts)
    ? ext.regex_scripts
    : Array.isArray(obj.regex_scripts)
      ? obj.regex_scripts
      : []

  const regexScripts: PresetRegexScript[] = []
  for (const item of rawRegex) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === "string" ? rec.id : `regex_${regexScripts.length}`
    regexScripts.push({
      id,
      scriptName: typeof rec.scriptName === "string" ? rec.scriptName : id,
      findRegex: typeof rec.findRegex === "string" ? rec.findRegex : "",
      replaceString: typeof rec.replaceString === "string" ? rec.replaceString : "",
      disabled: rec.disabled === true,
      placement: Array.isArray(rec.placement) ? rec.placement.filter((n): n is number => typeof n === "number") : undefined,
    })
  }

  return {
    id: fileName.replace(/\.preset\.json$/i, ""),
    name: typeof obj.name === "string" && obj.name ? obj.name : fileName.replace(/\.preset\.json$/i, ""),
    prompts,
    regexScripts,
  }
}

/**
 * Safely hydrates OpenTrope workspace panels from disk (`设定/`, `大纲/`, `正文/`, `追踪/`).
 */
export function loadStoryWorkspaceSnapshot(directory: string, locale: StoryLocale = "en"): HydratedStoryWorkspace {
  const scanned = scanStoryWorkspace(directory)

  const rawVars = safeReadJson(path.join(directory, "追踪", "variables.current.json"))
  const variables: VariableTree =
    rawVars && typeof rawVars === "object" && !Array.isArray(rawVars) ? (rawVars as VariableTree) : {}

  const branches: StoryBranchSummary[] = [
    {
      id: "main",
      name: "main",
      isMain: true,
      floorCount: scanned.summary.chapterCount,
      variableDiffCount: 0,
    },
  ]

  const branchesDir = path.join(directory, "追踪", "branches")
  try {
    if (fs.existsSync(branchesDir)) {
      for (const entry of fs.readdirSync(branchesDir, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue
        const branchName = entry.name.replace(/\.json$/i, "")
        branches.push({
          id: `branch:${branchName}`,
          name: branchName,
          isMain: false,
          floorCount: 0,
          variableDiffCount: 0,
        })
      }
    }
  } catch {
    // Ignore optional branches folder errors
  }

  let preset: PresetDefinition | undefined
  const presetDir = path.join(directory, "设定", "预设")
  try {
    if (fs.existsSync(presetDir)) {
      const presetFile = fs.readdirSync(presetDir).find((f) => f.toLowerCase().endsWith(".preset.json"))
      if (presetFile) {
        preset = parsePresetFromJson(presetFile, safeReadJson(path.join(presetDir, presetFile)))
      }
    }
  } catch {
    // Ignore optional preset errors
  }

  const greetings: GreetingOption[] = []
  const charDir = path.join(directory, "设定", "角色")
  try {
    if (fs.existsSync(charDir)) {
      const cardFile = fs.readdirSync(charDir).find((f) => f.toLowerCase().endsWith(".card.json"))
      if (cardFile) {
        const cardJson = safeReadJson(path.join(charDir, cardFile)) as Record<string, unknown> | undefined
        const data =
          cardJson?.data && typeof cardJson.data === "object" ? (cardJson.data as Record<string, unknown>) : cardJson
        if (data && typeof data.first_mes === "string" && data.first_mes.trim()) {
          greetings.push({
            index: 0,
            label: tr(locale, "Primary Greeting", "默认开场白"),
            rawText: data.first_mes,
            isPrimary: true,
          })
        }
        if (data && Array.isArray(data.alternate_greetings)) {
          data.alternate_greetings.forEach((g, idx) => {
            if (typeof g === "string" && g.trim()) {
              greetings.push({
                index: idx + 1,
                label: tr(locale, `Alternate Greeting #${idx + 1}`, `备选开局 #${idx + 1}`),
                rawText: g,
                isPrimary: false,
              })
            }
          })
        }
      }
    }
  } catch {
    // Ignore optional card parsing errors
  }

  return {
    directory,
    roots: scanned.roots,
    summary: scanned.summary,
    variables,
    branches,
    preset,
    worldbookGroups: [],
    greetings,
  }
}

/**
 * Extracts OpenTrope preset bindings, default mode, and legacy locale from the active location's config documents.
 */
export function extractOpenTropeConfig(configDocuments: readonly { readonly type: string; readonly info?: unknown }[] | undefined): {
  readonly configured: boolean
  readonly defaultMode?: "plan" | "write" | "tavern"
  readonly legacyLocale?: "en" | "zh"
  readonly settlement?: "auto" | "inline-only" | "off"
  readonly presetBindings: readonly PresetBindingSpec[]
} {
  if (!configDocuments) return { configured: false, presetBindings: [] }
  let configured = false
  let defaultMode: "plan" | "write" | "tavern" | undefined
  let legacyLocale: "en" | "zh" | undefined
  let settlement: "auto" | "inline-only" | "off" | undefined
  let presetBindings: readonly PresetBindingSpec[] = []

  for (const doc of configDocuments) {
    if (doc.type !== "document" || !doc.info || typeof doc.info !== "object") continue
    const ot = (doc.info as Record<string, unknown>).opentrope
    if (!ot || typeof ot !== "object") continue
    configured = true
    const rec = ot as Record<string, unknown>
    if (rec.mode === "plan" || rec.mode === "write" || rec.mode === "tavern") {
      defaultMode = rec.mode
    }
    if (rec.locale === "en" || rec.locale === "zh") {
      legacyLocale = rec.locale
    }
    if (rec.settlement === "auto" || rec.settlement === "inline-only" || rec.settlement === "off") {
      settlement = rec.settlement
    }
    if (Array.isArray(rec.preset_bindings)) {
      presetBindings = rec.preset_bindings as PresetBindingSpec[]
    }
  }

  return { configured, defaultMode, legacyLocale, settlement, presetBindings }
}
