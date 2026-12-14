/**
 * @opentrope/story-core — Scoped Prompt Assembler
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Orchestrates ScopeGate + ConcurrentPresetRouter + DualModeOverlayFilter +
 * World Info Variable Pre-Scan + Multi-Role Prompt Assembly (`pos=0` markers,
 * `pos=1` in-chat depth injections, `squash_system_messages`, trailing assistant
 * prefills, and `{{xbgetvar::...}}` soft-linked macros).
 */

import {
  loadProjectXbGetVarMap,
  resolveXbGetVarDetailed,
  type JsonObject,
  type XbGetVarProjectMap,
} from "@opentrope/story-state"
import type {
  AllStoryModes,
  BuildPresetMode,
  CharacterCardV3Document,
  ChatMessage,
  LorebookEntryRecord,
  PresetOverlayConfig,
  PresetRegexScript,
  PresetSamplingParams,
  SkillName,
  StoryStateBridge,
  SubagentName,
  TavernCompatBridge,
  VariableTree,
} from "../types.ts"
import { DualModeOverlayFilter, type OverlayResolutionResult } from "./overlay-filter.ts"
import { ConcurrentPresetRouter, type ResolvedPresetRoute } from "./preset-router.ts"
import { ScopeGate, type ScopeGateDecision } from "./scope-gate.ts"
import { filterStyleGuideSections, parseStyleGuideMarkdown } from "./style-guide.ts"

export interface PromptAssemblyRequest {
  mode: AllStoryModes
  sessionKind: "main" | "subagent" | "utility"
  providerId: string
  modelId: string
  rootMode?: AllStoryModes
  buildPreset?: BuildPresetMode
  activeSkill?: SkillName | string | null
  subagentName?: SubagentName | string | null
  branchId?: string
  systemInstruction?: string
  userPrompt: string
  chatHistory?: ChatMessage[]
  characterCard?: CharacterCardV3Document | null
  protagonistCard?: CharacterCardV3Document | null
  lorebookEntries?: LorebookEntryRecord[]
  styleGuideMarkdown?: string | null
  overlayOverride?: PresetOverlayConfig
  /** Optional workspace root for loading `.opentrope/xbgetvar-map.json` overrides. */
  projectRoot?: string
  /** Optional explicit `xbgetvar` mapping overrides (takes precedence over built-in semantic mappings). */
  xbGetVarMappings?: XbGetVarProjectMap
  forceEnableScope?: boolean
  forceDisableScope?: boolean
}

export interface AssembledTurnContext {
  scope: ScopeGateDecision
  route: ResolvedPresetRoute | null
  overlay: OverlayResolutionResult | null
  messages: ChatMessage[]
  sampling: PresetSamplingParams
  regexScripts: PresetRegexScript[]
  activatedWorldInfoIds: Array<string | number>
  activatedStyleSectionIds: string[]
  styleText?: string
  trailingAssistantPrefill: string | null
}

function squashConsecutiveSystemMessages(messages: ChatMessage[]): ChatMessage[] {
  const result: ChatMessage[] = []
  for (const msg of messages) {
    if (msg.role === "system" && result.length > 0 && result[result.length - 1].role === "system") {
      const prev = result[result.length - 1]
      prev.content = prev.content ? `${prev.content}\n\n${msg.content}` : msg.content
    } else {
      result.push({ ...msg })
    }
  }
  return result
}

function insertAtDepth(
  history: ChatMessage[],
  injections: Array<{ depth: number; role: "system" | "user" | "assistant"; content: string; order: number }>,
): ChatMessage[] {
  if (injections.length === 0) return [...history]
  const sorted = [...injections].sort((a, b) => a.order - b.order)
  const out = [...history]
  // Insert deeper injections first so shallow indices remain stable
  const byDepthDesc = [...sorted].sort((a, b) => b.depth - a.depth || a.order - b.order)
  for (const inj of byDepthDesc) {
    const clampedDepth = Math.max(0, Math.min(inj.depth, out.length))
    const insertIdx = out.length - clampedDepth
    out.splice(insertIdx, 0, {
      role: inj.role,
      content: inj.content,
    })
  }
  return out
}

function basicMacroExpand(
  text: string,
  vars: {
    charName: string
    userName: string
    lastMessage: string
    lastUserMessage: string
    variables: VariableTree
    xbLookup: Map<string, string>
  },
): string {
  if (!text || !text.includes("{{")) return text
  return text
    .replace(/\{\{char\}\}/gi, vars.charName)
    .replace(/\{\{user\}\}/gi, vars.userName)
    .replace(/\{\{LastMessage\}\}/gi, vars.lastMessage)
    .replace(/\{\{LastUserMessage\}\}/gi, vars.lastUserMessage)
    .replace(/\{\{xbgetvar::([^}]+)\}\}/gi, (_m, key: string) => vars.xbLookup.get(key.trim()) ?? "")
    .replace(/\{\{getvar::([^}]+)\}\}/gi, (_m, key: string) => {
      const parts = key.trim().split(".")
      let cur: unknown = vars.variables
      for (const p of parts) {
        if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
          cur = (cur as Record<string, unknown>)[p]
        } else {
          return ""
        }
      }
      return cur === undefined || cur === null ? "" : String(cur)
    })
}

export class ScopedPromptAssembler {
  private readonly scopeGate: ScopeGate
  private readonly presetRouter: ConcurrentPresetRouter
  private readonly overlayFilter: DualModeOverlayFilter
  private readonly tavernCompat?: TavernCompatBridge
  private readonly storyState?: StoryStateBridge

  constructor(options: {
    scopeGate?: ScopeGate
    presetRouter: ConcurrentPresetRouter
    overlayFilter?: DualModeOverlayFilter
    tavernCompat?: TavernCompatBridge
    storyState?: StoryStateBridge
  }) {
    this.scopeGate = options.scopeGate ?? new ScopeGate()
    this.presetRouter = options.presetRouter
    this.overlayFilter = options.overlayFilter ?? new DualModeOverlayFilter()
    this.tavernCompat = options.tavernCompat
    this.storyState = options.storyState
  }

  async assembleForTurn(request: PromptAssemblyRequest): Promise<AssembledTurnContext> {
    const scope = this.scopeGate.evaluate({
      mode: request.mode,
      sessionKind: request.sessionKind,
      rootMode: request.rootMode,
      buildPreset: request.buildPreset,
      activeSkill: request.activeSkill,
      subagentName: request.subagentName,
      forceEnable: request.forceEnableScope,
      forceDisable: request.forceDisableScope,
    })

    const baseHistory = request.chatHistory ? request.chatHistory.map((m) => ({ ...m })) : []

    if (!scope.active) {
      const messages: ChatMessage[] = []
      if (request.systemInstruction?.trim()) {
        messages.push({ role: "system", content: request.systemInstruction.trim() })
      }
      messages.push(...baseHistory)
      if (request.userPrompt.trim()) {
        messages.push({ role: "user", content: request.userPrompt })
      }
      return {
        scope,
        route: null,
        overlay: null,
        messages,
        sampling: {},
        regexScripts: [],
        activatedWorldInfoIds: [],
        activatedStyleSectionIds: [],
        trailingAssistantPrefill: null,
      }
    }

    const branchId = request.branchId ?? "main"
    const overlayMode: AllStoryModes = scope.overlayMode === "none" ? "write" : scope.overlayMode
    const route = scope.applyTavernPreset
      ? await this.presetRouter.resolve(request.providerId, request.modelId)
      : null

    const overlay =
      scope.applyTavernPreset && route
        ? this.overlayFilter.apply(
            route.preset,
            overlayMode,
            {
              ...route.overlay,
              ...request.overlayOverride,
              mode: overlayMode,
            },
          )
        : null

    const filteredStyle =
      scope.applyStyleGuide && request.styleGuideMarkdown
        ? filterStyleGuideSections(
            parseStyleGuideMarkdown(request.styleGuideMarkdown),
            request.overlayOverride?.styleSectionOverrides,
          )
        : null
    const styleText = filteredStyle?.text.trim() ?? ""
    const activatedStyleSectionIds = filteredStyle ? [...filteredStyle.enabledIds] : []

    // Gather live state, variable pre-scan text, and hierarchical summary from @opentrope/story-state
    const variables: VariableTree = this.storyState
      ? await this.storyState.getLatestVariables(branchId)
      : {}
    const preScan = this.storyState
      ? await this.storyState.getWorldInfoPreScanText(branchId)
      : null
    const summaryText = this.storyState
      ? await this.storyState.recallSummaries(branchId, { maxTokens: 1500 })
      : ""

    // Combine card lorebook + explicit workspace lorebook entries
    const combinedEntries: LorebookEntryRecord[] = [
      ...(request.characterCard?.data.character_book?.entries ?? []),
      ...(request.lorebookEntries ?? []),
    ]

    const recentTextSamples = [
      ...baseHistory.slice(-6).map((m) => m.content),
      request.userPrompt,
    ].filter(Boolean)

    let beforeCharText = ""
    let afterCharText = ""
    let wiDepthInjections: Array<{ depth: number; role: "system" | "user" | "assistant"; content: string; order: number }> = []
    let activatedWorldInfoIds: Array<string | number> = []

    const charName = request.characterCard?.data.name ?? "Narrator"
    const userName = request.protagonistCard?.data.name ?? "Protagonist"

    if (combinedEntries.length > 0) {
      if (this.tavernCompat) {
        const scanResult = await this.tavernCompat.scanWorldInfo(combinedEntries, {
          recentMessages: recentTextSamples,
          virtualScanTexts: preScan ? [preScan] : [],
          recursive: true,
          variables,
          charName,
          userName,
        })
        beforeCharText = scanResult.beforeChar.map((e) => e.content).join("\n\n")
        afterCharText = scanResult.afterChar.map((e) => e.content).join("\n\n")
        wiDepthInjections = scanResult.atDepth.map((d, idx) => ({
          depth: d.depth,
          role: d.role ?? "system",
          content: d.entry.content,
          order: d.entry.insertion_order ?? idx,
        }))
        activatedWorldInfoIds = scanResult.activatedIds
      } else {
        // Built-in pure fallback keyword trigger (when tavernCompat bridge is not injected)
        const corpus = [
          ...recentTextSamples,
          ...(preScan?.shouldScan ? [preScan.text] : []),
        ].join("\n").toLowerCase()
        const matched = combinedEntries
          .filter((entry) => {
            if (!entry.enabled) return false
            if (entry.constant) return true
            return entry.keys.some((k) => k && corpus.includes(k.toLowerCase()))
          })
          .sort((a, b) => (a.insertion_order ?? 0) - (b.insertion_order ?? 0))

        beforeCharText = matched
          .filter((e) => e.position === "before_char" || e.position === 0 || e.position === undefined)
          .map((e) => e.content)
          .join("\n\n")
        afterCharText = matched
          .filter((e) => e.position === "after_char" || e.position === 1)
          .map((e) => e.content)
          .join("\n\n")
        activatedWorldInfoIds = matched.map((e, i) => e.uid ?? e.id ?? i)
      }
    }

    // Pre-resolve any {{xbgetvar::...}} tokens referenced in active preset prompts, World Info, or card fields.
    // Project-level `.opentrope/xbgetvar-map.json` takes higher precedence than built-in semantic mappings.
    const xbLookup = new Map<string, string>()
    const projectXbMappings: XbGetVarProjectMap =
      request.xbGetVarMappings ??
      (request.projectRoot ? loadProjectXbGetVarMap(request.projectRoot) : {})
    const hasProjectXbMappings = Object.keys(projectXbMappings).length > 0

    if (this.storyState || hasProjectXbMappings) {
      const xbKeys = new Set<string>()
      const xbRegex = /\{\{xbgetvar::([^}]+)\}\}/gi
      const collectXbKeys = (text: string | undefined): void => {
        if (!text || !text.includes("{{")) return
        xbRegex.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = xbRegex.exec(text)) !== null) {
          xbKeys.add(match[1].trim())
        }
      }
      if (overlay) {
        for (const p of overlay.orderedActivePrompts) collectXbKeys(p.content)
      }
      collectXbKeys(beforeCharText)
      collectXbKeys(afterCharText)
      for (const inj of wiDepthInjections) collectXbKeys(inj.content)
      collectXbKeys(request.characterCard?.data.description)
      collectXbKeys(request.characterCard?.data.personality)
      collectXbKeys(request.characterCard?.data.scenario)
      collectXbKeys(request.characterCard?.data.mes_example)
      collectXbKeys(request.characterCard?.data.extensions?.depth_prompt?.prompt)

      for (const key of xbKeys) {
        if (hasProjectXbMappings) {
          const overrideDetail = resolveXbGetVarDetailed(key, {
            variables: variables as JsonObject,
            projectMappings: projectXbMappings,
            projectRoot: request.projectRoot,
            recalledSummary: summaryText || undefined,
            writingStyle: styleText || undefined,
            branchId,
          })
          if (overrideDetail.source === "override" && overrideDetail.value !== undefined) {
            xbLookup.set(key, overrideDetail.value)
            continue
          }
        }
        if (this.storyState) {
          xbLookup.set(key, await this.storyState.resolveXbGetVar(key, branchId))
        }
      }
    }

    const lastMessage = baseHistory.length > 0 ? baseHistory[baseHistory.length - 1].content : ""
    const lastUserMessage =
      [...baseHistory].reverse().find((m) => m.role === "user")?.content ?? request.userPrompt

    const expand = (text: string): string => {
      if (this.tavernCompat) {
        return this.tavernCompat.evaluateMacros(text, {
          charName,
          userName,
          lastMessage,
          lastUserMessage,
          getVar: (p) => {
            const parts = p.split(".")
            let cur: unknown = variables
            for (const part of parts) {
              if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
                cur = (cur as Record<string, unknown>)[part]
              } else {
                return undefined
              }
            }
            return cur
          },
          getXbVar: (key) => xbLookup.get(key) ?? "",
        })
      }
      return basicMacroExpand(text, {
        charName,
        userName,
        lastMessage,
        lastUserMessage,
        variables,
        xbLookup,
      })
    }

    // Build chat history with user prompt appended + pos=1 depth injections
    const conversationMessages: ChatMessage[] = [...baseHistory]
    if (request.userPrompt.trim()) {
      conversationMessages.push({ role: "user", content: request.userPrompt })
    }

    const depthInjections = [...wiDepthInjections]
    if (request.characterCard?.data.extensions?.depth_prompt?.prompt) {
      const dp = request.characterCard.data.extensions.depth_prompt
      depthInjections.push({
        depth: dp.depth ?? 4,
        role: dp.role ?? "system",
        content: expand(dp.prompt),
        order: 999,
      })
    }

    // Assemble messages according to Preset PromptManager order if preset is bound
    let assembled: ChatMessage[] = []
    if (overlay) {
      const markerValues: Record<string, string> = {
        personaDescription: request.protagonistCard?.data.description ?? "",
        worldInfoBefore: expand(beforeCharText),
        charDescription: expand(request.characterCard?.data.description ?? ""),
        charPersonality: expand(request.characterCard?.data.personality ?? ""),
        scenario: expand(request.characterCard?.data.scenario ?? ""),
        worldInfoAfter: expand(afterCharText),
        dialogueExamples: expand(request.characterCard?.data.mes_example ?? ""),
      }

      for (const promptEntry of overlay.orderedActivePrompts) {
        if (promptEntry.injection_position === 1 && !promptEntry.marker) {
          if (promptEntry.content?.trim()) {
            depthInjections.push({
              depth: promptEntry.injection_depth ?? 0,
              role: promptEntry.role ?? "system",
              content: expand(promptEntry.content),
              order: promptEntry.injection_order ?? 100,
            })
          }
          continue
        }

        if (promptEntry.identifier === "chatHistory") {
          const withDepth = insertAtDepth(conversationMessages, depthInjections)
          assembled.push(...withDepth)
          continue
        }

        if (promptEntry.marker && promptEntry.identifier in markerValues) {
          const val = markerValues[promptEntry.identifier]
          if (val.trim()) {
            assembled.push({
              role: promptEntry.role ?? "system",
              content: val,
            })
          }
          continue
        }

        if (promptEntry.content?.trim()) {
          assembled.push({
            role: promptEntry.role ?? "system",
            content: expand(promptEntry.content),
          })
        }
      }

      // If preset had no chatHistory marker, append conversation at the end
      const hasChatHistoryMarker = overlay.orderedActivePrompts.some(
        (p) => p.identifier === "chatHistory",
      )
      if (!hasChatHistoryMarker) {
        assembled.push(...insertAtDepth(conversationMessages, depthInjections))
      }

      // Prepend explicit systemInstruction / style guide / hierarchical summary if not already injected
      const prefixBlocks: ChatMessage[] = []
      if (request.systemInstruction?.trim()) {
        prefixBlocks.push({ role: "system", content: request.systemInstruction.trim() })
      }
      if (styleText && !assembled.some((m) => m.content.includes(styleText))) {
        prefixBlocks.push({
          role: "system",
          content: `[Style Guide]\n${styleText}`,
        })
      }
      if (summaryText.trim() && !assembled.some((m) => m.content.includes(summaryText.trim()))) {
        prefixBlocks.push({
          role: "system",
          content: `[Story Summary]\n${summaryText.trim()}`,
        })
      }
      assembled = [...prefixBlocks, ...assembled]

      if (route?.sampling.squash_system_messages) {
        assembled = squashConsecutiveSystemMessages(assembled)
      }
    } else {
      // No preset bound yet (or light mode), still assemble Style + WorldInfo + Card + Summary cleanly
      if (request.systemInstruction?.trim()) {
        assembled.push({ role: "system", content: request.systemInstruction.trim() })
      }
      if (styleText) {
        assembled.push({ role: "system", content: `[Style Guide]\n${styleText}` })
      }
      if (beforeCharText.trim()) {
        assembled.push({ role: "system", content: expand(beforeCharText) })
      }
      if (request.characterCard?.data.description?.trim()) {
        assembled.push({
          role: "system",
          content: expand(request.characterCard.data.description),
        })
      }
      if (afterCharText.trim()) {
        assembled.push({ role: "system", content: expand(afterCharText) })
      }
      if (summaryText.trim()) {
        assembled.push({ role: "system", content: `[Story Summary]\n${summaryText.trim()}` })
      }
      assembled.push(...insertAtDepth(conversationMessages, depthInjections))
    }

    // Collect stacked regex scripts: Overlay-effective preset regex first, then Character Card regex
    const stackedRegex: PresetRegexScript[] = scope.applyTavernPreset
      ? [
          ...(overlay?.effectiveRegexScripts ?? route?.regexScripts ?? []),
          ...(request.characterCard?.data.extensions?.regex_scripts ?? []),
        ]
      : []

    const lastMsg = assembled[assembled.length - 1]
    const trailingAssistantPrefill =
      scope.level === "light"
        ? null
        : lastMsg && lastMsg.role === "assistant"
          ? lastMsg.content
          : null

    return {
      scope,
      route,
      overlay,
      messages: assembled,
      sampling: scope.level === "light" ? {} : (route?.sampling ?? {}),
      regexScripts: stackedRegex,
      activatedWorldInfoIds,
      activatedStyleSectionIds,
      ...(styleText ? { styleText } : {}),
      trailingAssistantPrefill,
    }
  }
}
