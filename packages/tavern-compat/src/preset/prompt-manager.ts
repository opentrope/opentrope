/**
 * OpenTrope Tavern Compatibility Engine — Preset PromptManager & Multi-Role Assembler
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Multi-role `system`/`user`/`assistant` prompt assembly, `pos=0` relative
 * markers, `pos=1` in-chat `injection_depth` splicing, World Info `atDepth`
 * and `depth_prompt` injection, `squash_system_messages`, and trailing
 * `assistant` prefill handling are adapted from SillyTavern's PromptManager
 * (AGPL-3.0).
 */

import {
  RegexPlacement,
  type AssembledMessage,
  type CharacterBookEntry,
  type ChatRole,
  type MacroContext,
  type PromptAssemblyInput,
  type PromptAssemblyResult,
  type RegexScript,
  type WorldInfoActivatedEntry,
} from "../types.ts"
import { runRegexScripts } from "../regex/engine.ts"
import { evaluateMacros } from "../sandbox/macros.ts"
import { QuickJsEjsSandbox } from "../sandbox/quickjs-ejs.ts"
import { scanWorldInfo } from "../world-info/engine.ts"
import {
  DEFAULT_PROMPT_ORDER_CHARACTER_ID,
  KNOWN_MARKER_IDENTIFIERS,
  extractSamplingParams,
  getOrderedPrompts,
  selectPromptOrderGroup,
} from "./parser.ts"

interface DepthInjection {
  depth: number
  order: number
  role: ChatRole
  content: string
  source: string
  sequence: number
}

function normalizeDepthPromptRole(role: ChatRole | number | undefined): ChatRole {
  if (role === "user" || role === 1) return "user"
  if (role === "assistant" || role === 2) return "assistant"
  return "system"
}

function getLastMessageByRole(
  chatHistory: PromptAssemblyInput["chatHistory"],
  role?: ChatRole,
): string {
  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const msg = chatHistory[i]
    if (!role || msg.role === role) {
      return msg.content
    }
  }
  return ""
}

function squashConsecutiveSystemMessages(
  messages: AssembledMessage[],
): AssembledMessage[] {
  const result: AssembledMessage[] = []
  for (const msg of messages) {
    const prev = result[result.length - 1]
    if (prev && prev.role === "system" && msg.role === "system") {
      prev.content = prev.content
        ? `${prev.content}\n\n${msg.content}`
        : msg.content
      prev.sources = [...(prev.sources ?? []), ...(msg.sources ?? [])]
    } else {
      result.push({
        role: msg.role,
        content: msg.content,
        sources: msg.sources ? [...msg.sources] : undefined,
      })
    }
  }
  return result
}

/**
 * SillyTavern-compatible multi-role PromptManager.
 */
export class PromptManager {
  private readonly ejsSandbox: QuickJsEjsSandbox

  constructor(ejsSandbox?: QuickJsEjsSandbox) {
    this.ejsSandbox = ejsSandbox ?? new QuickJsEjsSandbox()
  }

  async assemble(input: PromptAssemblyInput): Promise<PromptAssemblyResult> {
    const {
      preset,
      overlay,
      characterId = DEFAULT_PROMPT_ORDER_CHARACTER_ID,
      card,
      extraWorldInfoEntries = [],
      chatHistory = [],
      personaDescription = "",
      authorsNote = "",
      variables,
      virtualScanTexts = [],
      worldInfoOptions,
      stripTrailingPrefill = false,
      evaluateWorldInfoEjs = true,
      ejsTimeoutMs = 500,
      extraRegexScripts = [],
      random,
    } = input

    const charName = input.charName ?? card?.data.name ?? ""
    const userName = input.userName ?? "User"
    const samplingParams = extractSamplingParams(preset, overlay)
    const selectedOrderGroup = selectPromptOrderGroup(preset, characterId)
    const orderedPrompts = getOrderedPrompts(preset, { characterId, overlay })

    const macroCtx: MacroContext = {
      char: charName,
      user: userName,
      persona: personaDescription,
      lastMessage: getLastMessageByRole(chatHistory),
      lastUserMessage: getLastMessageByRole(chatHistory, "user"),
      lastCharMessage: getLastMessageByRole(chatHistory, "assistant"),
      variables,
      random,
    }

    const evalMacroText = (raw: string): string =>
      evaluateMacros(raw, macroCtx).text

    // Collect stacked prompt-time regex scripts (Preset + Card + Extra)
    const allRegexScripts: RegexScript[] = [
      ...(preset.extensions?.regex_scripts ?? []),
      ...(card?.data.extensions?.regex_scripts ?? []),
      ...extraRegexScripts,
    ]

    // 1. Scan World Info (combining card character_book + extra entries + virtual pre-scan)
    const cardBook = card?.data.character_book
    const allWiEntries: CharacterBookEntry[] = [
      ...(cardBook?.entries ?? []),
      ...extraWorldInfoEntries,
    ]

    const worldInfoResult = scanWorldInfo(allWiEntries, {
      messages: chatHistory,
      scanDepth: worldInfoOptions?.scanDepth ?? cardBook?.scan_depth ?? 4,
      tokenBudget: worldInfoOptions?.tokenBudget ?? cardBook?.token_budget ?? 0,
      recursiveScanning:
        worldInfoOptions?.recursiveScanning ??
        cardBook?.recursive_scanning ??
        true,
      virtualScanTexts,
      characterFields: {
        description: card?.data.description,
        personality: card?.data.personality,
        scenario: card?.data.scenario,
        personaDescription,
        creatorNotes: card?.data.creator_notes,
        depthPrompt: card?.data.extensions?.depth_prompt?.prompt,
      },
      random,
      ...worldInfoOptions,
    })

    // 2. Render EJS templates (QuickJS WASM), evaluate macros, and run WORLD_INFO regex on activated entries
    const ejsErrors: Array<{ entryComment: string; error: string }> = []
    const renderedWiContents = new Map<WorldInfoActivatedEntry, string>()

    const renderActivatedEntry = async (
      item: WorldInfoActivatedEntry,
    ): Promise<string> => {
      let text = item.entry.content ?? ""
      if (evaluateWorldInfoEjs && text.includes("<%")) {
        const res = await this.ejsSandbox.render(text, {
          variables,
          char: charName,
          user: userName,
          timeoutMs: ejsTimeoutMs,
        })
        if (res.ok) {
          text = res.output
        } else {
          ejsErrors.push({
            entryComment: item.entry.comment ?? String(item.entry.id ?? "unknown"),
            error: res.error ?? "EJS evaluation failed",
          })
          text = ""
        }
      }
      text = evalMacroText(text)
      if (allRegexScripts.length > 0 && text) {
        text = runRegexScripts(text, allRegexScripts, {
          placement: RegexPlacement.WORLD_INFO,
          isPrompt: true,
          substituteMacros: evalMacroText,
        })
      }
      return text
    }

    for (const item of worldInfoResult.activated) {
      const rendered = await renderActivatedEntry(item)
      renderedWiContents.set(item, rendered)
    }

    const joinWiSlot = (items: WorldInfoActivatedEntry[]): string =>
      items
        .map((item) => renderedWiContents.get(item) ?? "")
        .filter((s) => s.length > 0)
        .join("\n")

    // 3. Prepare marker slot contents
    const wiBeforeText = joinWiSlot(worldInfoResult.beforeChar)
    const wiAfterText = joinWiSlot(worldInfoResult.afterChar)
    const emTopText = joinWiSlot(worldInfoResult.emTop)
    const emBottomText = joinWiSlot(worldInfoResult.emBottom)
    const anTopText = joinWiSlot(worldInfoResult.anTop)
    const anBottomText = joinWiSlot(worldInfoResult.anBottom)

    const dialogueExamplesCombined = [
      emTopText,
      evalMacroText(card?.data.mes_example ?? ""),
      emBottomText,
    ]
      .filter((s) => s.trim().length > 0)
      .join("\n")

    const authorsNoteCombined = [
      anTopText,
      evalMacroText(authorsNote),
      anBottomText,
    ]
      .filter((s) => s.trim().length > 0)
      .join("\n")

    const markerContents: Record<string, string> = {
      personaDescription: evalMacroText(personaDescription),
      worldInfoBefore: wiBeforeText,
      charDescription: evalMacroText(card?.data.description ?? ""),
      charPersonality: evalMacroText(card?.data.personality ?? ""),
      scenario: evalMacroText(card?.data.scenario ?? ""),
      worldInfoAfter: wiAfterText,
      dialogueExamples: dialogueExamplesCombined,
      authorsNote: authorsNoteCombined,
    }

    // 4. Prepare chat history with promptOnly regex applied + collect all in-chat depth injections
    const processedHistory: AssembledMessage[] = chatHistory.map((msg, idx) => {
      const depthFromEnd = chatHistory.length - 1 - idx
      let content = evalMacroText(msg.content)
      if (allRegexScripts.length > 0) {
        const placement =
          msg.role === "user"
            ? RegexPlacement.USER_INPUT
            : msg.role === "assistant"
              ? RegexPlacement.AI_OUTPUT
              : RegexPlacement.WORLD_INFO
        content = runRegexScripts(content, allRegexScripts, {
          placement,
          depth: depthFromEnd,
          isPrompt: true,
          substituteMacros: evalMacroText,
        })
      }
      return {
        role: msg.role,
        content,
        sources: [`chatHistory[${idx}]`],
      }
    })

    const depthInjections: DepthInjection[] = []
    let injSeq = 0

    // 4a. Preset `pos=1` (`injection_position === 1`) enabled prompts
    let pos1InjectionsCount = 0
    for (const item of orderedPrompts) {
      if (!item.enabled || item.injectionPosition !== 1) continue
      const content = evalMacroText(item.prompt.content ?? "")
      if (!content.trim()) continue
      pos1InjectionsCount++
      depthInjections.push({
        depth: Math.max(0, item.injectionDepth),
        order: item.injectionOrder,
        role: item.role,
        content,
        source: `preset:pos1:${item.identifier}`,
        sequence: injSeq++,
      })
    }

    // 4b. World Info `AT_DEPTH` (`extensions.position === 4`) entries
    let atDepthWorldInfoCount = 0
    for (const wi of worldInfoResult.atDepth) {
      const content = renderedWiContents.get(wi) ?? ""
      if (!content.trim()) continue
      atDepthWorldInfoCount++
      depthInjections.push({
        depth: Math.max(0, wi.depth),
        order: wi.insertionOrder,
        role: wi.role,
        content,
        source: `wi:depth:${wi.entry.comment ?? wi.entry.id ?? "entry"}`,
        sequence: injSeq++,
      })
    }

    // 4c. Card `extensions.depth_prompt`
    const depthPrompt = card?.data.extensions?.depth_prompt
    if (depthPrompt && depthPrompt.prompt?.trim()) {
      const content = evalMacroText(depthPrompt.prompt)
      if (content.trim()) {
        depthInjections.push({
          depth: Math.max(0, depthPrompt.depth ?? 4),
          order: 100,
          role: normalizeDepthPromptRole(depthPrompt.role),
          content,
          source: "card:depth_prompt",
          sequence: injSeq++,
        })
      }
    }

    // Splice depth injections into chatHistory cleanly (bucketed by insertion index)
    const splicedHistory = spliceDepthInjections(
      processedHistory,
      depthInjections,
    )

    // 5. Walk enabled `pos=0` prompts in exact `prompt_order`
    interface TaggedMessage extends AssembledMessage {
      fromPresetPostHistory: boolean
    }

    const assembled: TaggedMessage[] = []
    const appliedPromptIdentifiers: string[] = []
    let seenChatHistory = false

    for (const item of orderedPrompts) {
      if (!item.enabled || item.injectionPosition === 1) continue
      const id = item.identifier
      const isMarker =
        Boolean(item.prompt.marker) || KNOWN_MARKER_IDENTIFIERS.has(id)

      if (id === "chatHistory") {
        seenChatHistory = true
        appliedPromptIdentifiers.push(id)
        for (const histMsg of splicedHistory) {
          assembled.push({
            ...histMsg,
            fromPresetPostHistory: false,
          })
        }
        continue
      }

      if (isMarker) {
        const slotContent = markerContents[id]
        if (slotContent && slotContent.trim().length > 0) {
          appliedPromptIdentifiers.push(id)
          assembled.push({
            role: item.role,
            content: slotContent,
            sources: [`marker:${id}`],
            fromPresetPostHistory: false,
          })
        }
        continue
      }

      const content = evalMacroText(item.prompt.content ?? "")
      if (content.trim().length === 0) continue

      appliedPromptIdentifiers.push(id)
      assembled.push({
        role: item.role,
        content,
        sources: [`preset:${id}`],
        fromPresetPostHistory: seenChatHistory,
      })
    }

    // If preset had no chatHistory marker at all, append splicedHistory at the end
    if (!seenChatHistory && splicedHistory.length > 0) {
      for (const histMsg of splicedHistory) {
        assembled.push({
          ...histMsg,
          fromPresetPostHistory: false,
        })
      }
    }

    // 6. Detect & optionally strip trailing `assistant` prefill (for tool-calling turns)
    let strippedPrefillCount = 0
    if (stripTrailingPrefill) {
      while (
        assembled.length > 0 &&
        assembled[assembled.length - 1].role === "assistant" &&
        assembled[assembled.length - 1].fromPresetPostHistory
      ) {
        assembled.pop()
        strippedPrefillCount++
      }
    }

    const hasTrailingAssistantPrefill =
      assembled.length > 0 &&
      assembled[assembled.length - 1].role === "assistant" &&
      assembled[assembled.length - 1].fromPresetPostHistory

    const plainMessages: AssembledMessage[] = assembled.map(
      ({ role, content, sources }) => ({ role, content, sources }),
    )

    // 7. Apply `squash_system_messages` when enabled
    const finalMessages = samplingParams.squash_system_messages
      ? squashConsecutiveSystemMessages(plainMessages)
      : plainMessages

    return {
      messages: finalMessages,
      samplingParams,
      hasTrailingAssistantPrefill,
      strippedPrefillCount,
      appliedPromptIdentifiers,
      worldInfoResult,
      ejsErrors,
      diagnostics: {
        squashedSystemMessages: samplingParams.squash_system_messages,
        promptOrderCharacterId: selectedOrderGroup?.character_id ?? null,
        pos1InjectionsCount,
        atDepthWorldInfoCount,
      },
    }
  }
}

function spliceDepthInjections(
  history: AssembledMessage[],
  injections: DepthInjection[],
): AssembledMessage[] {
  if (injections.length === 0) return [...history]

  // Bucket injections by target insertion slot `0..history.length`
  // `depth = 0` -> slot `history.length` (after last message)
  // `depth = 1` -> slot `history.length - 1` (before last message)
  const buckets = new Map<number, DepthInjection[]>()
  for (const inj of injections) {
    const slot = Math.max(0, history.length - inj.depth)
    const list = buckets.get(slot) ?? []
    list.push(inj)
    buckets.set(slot, list)
  }

  for (const list of buckets.values()) {
    list.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order
      return a.sequence - b.sequence
    })
  }

  const out: AssembledMessage[] = []
  for (let i = 0; i <= history.length; i++) {
    const atSlot = buckets.get(i)
    if (atSlot) {
      for (const inj of atSlot) {
        out.push({
          role: inj.role,
          content: inj.content,
          sources: [inj.source],
        })
      }
    }
    if (i < history.length) {
      out.push(history[i])
    }
  }

  return out
}

const defaultPromptManager = new PromptManager()

/**
 * Convenience helper running `PromptManager.assemble(input)`.
 */
export function assemblePrompt(
  input: PromptAssemblyInput,
): Promise<PromptAssemblyResult> {
  return defaultPromptManager.assemble(input)
}
