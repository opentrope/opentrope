/**
 * OpenTrope Tavern Compatibility Engine — SillyTavern-Compatible World Info Engine
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Scanning, selective logic (`AND_ANY`, `NOT_ALL`, `NOT_ANY`, `AND_ALL`),
 * recursive activation, inclusion groups, priority/order resolution, and token
 * budget algorithms are adapted from SillyTavern's `world-info.js` (AGPL-3.0),
 * extended with OpenTrope's native Variable-to-WorldInfo `should_scan` virtual
 * pre-scan input channel.
 */

import {
  WorldInfoLogic,
  WorldInfoPosition,
  WorldInfoRole,
  type CharacterBookEntry,
  type ChatRole,
  type VirtualScanInput,
  type WorldInfoActivatedEntry,
  type WorldInfoScanInput,
  type WorldInfoScanResult,
} from "../types.ts"
import { compileRegexString, escapeRegExp } from "../regex/engine.ts"

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/
const CJK_GLOBAL_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g
const SLASH_KEY_RE = /^\/([\s\S]+)\/([dgimsuvy]*)$/

/**
 * Fast, deterministic CJK/Latin hybrid token estimator used when no custom
 * tokenizer is provided.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjkMatches = text.match(CJK_GLOBAL_RE)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const otherCount = Math.max(0, text.length - cjkCount)
  return Math.max(1, Math.ceil(cjkCount * 1.0 + otherCount / 4))
}

function resolvePosition(entry: CharacterBookEntry): WorldInfoPosition {
  const extPos = entry.extensions?.position
  if (typeof extPos === "number" && extPos >= 0 && extPos <= 7) {
    return extPos as WorldInfoPosition
  }
  if (typeof entry.position === "number" && entry.position >= 0 && entry.position <= 7) {
    return entry.position as WorldInfoPosition
  }
  const strPos = String(entry.position ?? "before_char").toLowerCase()
  switch (strPos) {
    case "after_char":
    case "after":
      return WorldInfoPosition.AFTER_CHAR
    case "an_top":
      return WorldInfoPosition.AN_TOP
    case "an_bottom":
      return WorldInfoPosition.AN_BOTTOM
    case "at_depth":
    case "depth":
      return WorldInfoPosition.AT_DEPTH
    case "em_top":
      return WorldInfoPosition.EM_TOP
    case "em_bottom":
      return WorldInfoPosition.EM_BOTTOM
    case "outlet":
      return WorldInfoPosition.OUTLET
    case "before_char":
    case "before":
    default:
      return WorldInfoPosition.BEFORE_CHAR
  }
}

function resolveRole(entry: CharacterBookEntry): ChatRole {
  const role = entry.extensions?.role
  if (role === WorldInfoRole.USER || (role as unknown) === "user") return "user"
  if (role === WorldInfoRole.ASSISTANT || (role as unknown) === "assistant") {
    return "assistant"
  }
  return "system"
}

function resolveSelectiveLogic(entry: CharacterBookEntry): WorldInfoLogic {
  const logic = entry.extensions?.selectiveLogic
  if (
    logic === WorldInfoLogic.AND_ANY ||
    logic === WorldInfoLogic.NOT_ALL ||
    logic === WorldInfoLogic.NOT_ANY ||
    logic === WorldInfoLogic.AND_ALL
  ) {
    return logic
  }
  return WorldInfoLogic.AND_ANY
}

function matchSingleKey(
  haystack: string,
  rawKey: string,
  opts: { caseSensitive: boolean; matchWholeWords: boolean; useRegex: boolean },
): boolean {
  const key = rawKey.trim()
  if (!key || !haystack) return false

  // Explicit `/pattern/flags` regex key (SillyTavern standard)
  if (opts.useRegex && SLASH_KEY_RE.test(key)) {
    const compiled = compileRegexString(key)
    if (compiled) {
      compiled.lastIndex = 0
      return compiled.test(haystack)
    }
  }

  // Whole-word match for non-CJK keys; CJK scripts do not use ASCII word boundaries
  if (opts.matchWholeWords && !CJK_RE.test(key)) {
    const flags = opts.caseSensitive ? "u" : "iu"
    const boundaryRe = new RegExp(
      `(?:^|[^\\p{L}\\p{N}_])${escapeRegExp(key)}(?:$|[^\\p{L}\\p{N}_])`,
      flags,
    )
    return boundaryRe.test(haystack)
  }

  if (opts.caseSensitive) {
    return haystack.includes(key)
  }
  return haystack.toLowerCase().includes(key.toLowerCase())
}

function evaluateKeyMatch(
  entry: CharacterBookEntry,
  haystack: string,
  globalCaseSensitive: boolean,
  globalWholeWords: boolean,
): { matched: boolean; matchedKeys: string[] } {
  const primaryKeys = (entry.keys ?? []).map((k) => k.trim()).filter(Boolean)
  if (primaryKeys.length === 0) {
    return { matched: false, matchedKeys: [] }
  }

  const caseSensitive =
    entry.extensions?.case_sensitive ?? entry.case_sensitive ?? globalCaseSensitive
  const matchWholeWords =
    entry.extensions?.match_whole_words ?? globalWholeWords
  const useRegex = entry.use_regex !== false

  const matchOpts = {
    caseSensitive: Boolean(caseSensitive),
    matchWholeWords: Boolean(matchWholeWords),
    useRegex,
  }

  const matchedPrimary: string[] = []
  for (const key of primaryKeys) {
    if (matchSingleKey(haystack, key, matchOpts)) {
      matchedPrimary.push(key)
    }
  }

  if (matchedPrimary.length === 0) {
    return { matched: false, matchedKeys: [] }
  }

  // Selective secondary key evaluation
  const secondaryKeys = (entry.secondary_keys ?? [])
    .map((k) => k.trim())
    .filter(Boolean)
  if (entry.selective === false || secondaryKeys.length === 0) {
    return { matched: true, matchedKeys: matchedPrimary }
  }

  const logic = resolveSelectiveLogic(entry)
  const matchedSecondary: string[] = []
  for (const secKey of secondaryKeys) {
    if (matchSingleKey(haystack, secKey, matchOpts)) {
      matchedSecondary.push(secKey)
    }
  }

  let secondaryPass = false
  switch (logic) {
    case WorldInfoLogic.AND_ANY:
      secondaryPass = matchedSecondary.length > 0
      break
    case WorldInfoLogic.AND_ALL:
      secondaryPass = matchedSecondary.length === secondaryKeys.length
      break
    case WorldInfoLogic.NOT_ANY:
      secondaryPass = matchedSecondary.length === 0
      break
    case WorldInfoLogic.NOT_ALL:
      secondaryPass = matchedSecondary.length < secondaryKeys.length
      break
  }

  if (!secondaryPass) {
    return { matched: false, matchedKeys: [] }
  }

  return {
    matched: true,
    matchedKeys: [...matchedPrimary, ...matchedSecondary],
  }
}

function buildMessageBuffer(
  messages: string[],
  depth: number,
  entry: CharacterBookEntry,
  characterFields?: WorldInfoScanInput["characterFields"],
): string {
  const effectiveDepth = Math.max(0, depth)
  const slice =
    effectiveDepth === 0 ? [] : messages.slice(Math.max(0, messages.length - effectiveDepth))

  const chunks: string[] = [...slice]
  const ext = entry.extensions
  if (characterFields && ext) {
    if (ext.match_character_description && characterFields.description) {
      chunks.push(characterFields.description)
    }
    if (ext.match_character_personality && characterFields.personality) {
      chunks.push(characterFields.personality)
    }
    if (ext.match_scenario && characterFields.scenario) {
      chunks.push(characterFields.scenario)
    }
    if (ext.match_persona_description && characterFields.personaDescription) {
      chunks.push(characterFields.personaDescription)
    }
    if (ext.match_creator_notes && characterFields.creatorNotes) {
      chunks.push(characterFields.creatorNotes)
    }
    if (ext.match_character_depth_prompt && characterFields.depthPrompt) {
      chunks.push(characterFields.depthPrompt)
    }
  }

  return chunks.join("\n")
}

function buildVirtualScanBuffer(
  virtualScanTexts?: Array<string | VirtualScanInput>,
): string {
  if (!virtualScanTexts || virtualScanTexts.length === 0) return ""
  const parts: string[] = []
  for (const item of virtualScanTexts) {
    if (typeof item === "string") {
      if (item.trim()) parts.push(item)
    } else if (item && item.shouldScan !== false && item.text.trim()) {
      parts.push(item.text)
    }
  }
  return parts.join("\n")
}

function getEntryStableKey(entry: CharacterBookEntry, index: number): string {
  if (entry.id !== undefined) return `id:${entry.id}`
  if (entry.uid !== undefined) return `uid:${entry.uid}`
  return `idx:${index}`
}

interface InternalCandidate {
  index: number
  activated: WorldInfoActivatedEntry
}

/**
 * Execute SillyTavern-compatible World Info activation with recursion,
 * selective logic, negative/positive `insertion_order`, token budget,
 * inclusion groups, and Variable-to-WorldInfo `should_scan` virtual pre-scan.
 */
export function scanWorldInfo(
  entries: CharacterBookEntry[],
  input: WorldInfoScanInput,
): WorldInfoScanResult {
  const normalizedMessages = (input.messages ?? []).map((m) =>
    typeof m === "string" ? m : m.content,
  )
  const globalScanDepth = input.scanDepth ?? 4
  const tokenBudget = input.tokenBudget ?? 0
  const recursiveScanning = input.recursiveScanning !== false
  const maxRecursionSteps = Math.max(0, input.maxRecursionSteps ?? 5)
  const globalCaseSensitive = Boolean(input.caseSensitive)
  const globalWholeWords = Boolean(input.matchWholeWords)
  const countTokens = input.countTokens ?? estimateTokens
  const random = input.random ?? Math.random
  const turnIndex = input.timedEffects?.turnIndex ?? normalizedMessages.length
  const stickyUntil = input.timedEffects?.stickyUntil ?? {}
  const cooldownUntil = input.timedEffects?.cooldownUntil ?? {}

  const virtualBuffer = buildVirtualScanBuffer(input.virtualScanTexts)

  const activatedByIndex = new Map<number, InternalCandidate>()

  const passesTimedAndProbability = (
    entry: CharacterBookEntry,
    stableKey: string,
  ): boolean => {
    const delay = entry.extensions?.delay
    if (typeof delay === "number" && delay > 0 && normalizedMessages.length < delay) {
      return false
    }
    const cd = cooldownUntil[stableKey]
    if (typeof cd === "number" && cd > turnIndex) {
      return false
    }
    if (entry.extensions?.useProbability) {
      const prob = entry.extensions.probability
      if (typeof prob === "number" && prob < 100) {
        if (prob <= 0) return false
        if (random() * 100 >= prob) return false
      }
    }
    return true
  }

  const createActivated = (
    entry: CharacterBookEntry,
    triggerReason: WorldInfoActivatedEntry["triggerReason"],
    matchedKeys: string[],
    recursionDepth: number,
  ): WorldInfoActivatedEntry => {
    const position = resolvePosition(entry)
    const insertionOrder =
      typeof entry.insertion_order === "number" ? entry.insertion_order : 0
    const priority =
      typeof entry.priority === "number" ? entry.priority : insertionOrder
    const depth =
      typeof entry.extensions?.depth === "number" ? entry.extensions.depth : 4
    const role = resolveRole(entry)
    const outletName =
      typeof entry.extensions?.outlet_name === "string" &&
      entry.extensions.outlet_name.trim()
        ? entry.extensions.outlet_name.trim()
        : undefined

    return {
      entry,
      position,
      insertionOrder,
      priority,
      depth,
      role,
      outletName,
      triggerReason,
      matchedKeys,
      recursionDepth,
      estimatedTokens: countTokens(entry.content ?? ""),
    }
  }

  // Pass 0: Constant, Sticky, Message History, and Variable Virtual Pre-Scan
  const newlyActivatedIndices: number[] = []

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry.enabled === false) continue

    const stableKey = getEntryStableKey(entry, i)

    // Constant entries always activate (subject to delay/cooldown/probability)
    if (entry.constant) {
      if (!passesTimedAndProbability(entry, stableKey)) continue
      const act = createActivated(entry, "constant", [], 0)
      activatedByIndex.set(i, { index: i, activated: act })
      newlyActivatedIndices.push(i)
      continue
    }

    // Sticky entries remain active across turns
    const stickyEnd = stickyUntil[stableKey]
    if (typeof stickyEnd === "number" && stickyEnd >= turnIndex) {
      const act = createActivated(entry, "sticky", [], 0)
      activatedByIndex.set(i, { index: i, activated: act })
      newlyActivatedIndices.push(i)
      continue
    }

    // Skip entries delayed until recursion during Pass 0
    const delayUntilRec = entry.extensions?.delay_until_recursion
    if (delayUntilRec === true || (typeof delayUntilRec === "number" && delayUntilRec > 0)) {
      continue
    }

    const entryDepth =
      typeof entry.extensions?.scan_depth === "number"
        ? entry.extensions.scan_depth
        : typeof entry.scan_depth === "number"
          ? entry.scan_depth
          : globalScanDepth

    const msgBuffer = buildMessageBuffer(
      normalizedMessages,
      entryDepth,
      entry,
      input.characterFields,
    )

    // Check message buffer first, then combined message + virtual pre-scan buffer
    const msgMatch = evaluateKeyMatch(
      entry,
      msgBuffer,
      globalCaseSensitive,
      globalWholeWords,
    )

    if (msgMatch.matched) {
      if (!passesTimedAndProbability(entry, stableKey)) continue
      const act = createActivated(entry, "primary_key", msgMatch.matchedKeys, 0)
      activatedByIndex.set(i, { index: i, activated: act })
      newlyActivatedIndices.push(i)
      continue
    }

    if (virtualBuffer) {
      const combinedBuffer = msgBuffer
        ? `${msgBuffer}\n${virtualBuffer}`
        : virtualBuffer
      const virtualMatch = evaluateKeyMatch(
        entry,
        combinedBuffer,
        globalCaseSensitive,
        globalWholeWords,
      )
      if (virtualMatch.matched) {
        if (!passesTimedAndProbability(entry, stableKey)) continue
        const act = createActivated(
          entry,
          "virtual_prescan",
          virtualMatch.matchedKeys,
          0,
        )
        activatedByIndex.set(i, { index: i, activated: act })
        newlyActivatedIndices.push(i)
      }
    }
  }

  // Recursion passes (1..maxRecursionSteps)
  let recursionPasses = 0
  let frontier = newlyActivatedIndices

  if (recursiveScanning && maxRecursionSteps > 0) {
    for (let step = 1; step <= maxRecursionSteps; step++) {
      if (frontier.length === 0) break

      const recursionParts: string[] = []
      for (const idx of frontier) {
        const candidate = activatedByIndex.get(idx)
        if (!candidate) continue
        if (candidate.activated.entry.extensions?.prevent_recursion) continue
        if (candidate.activated.entry.content) {
          recursionParts.push(candidate.activated.entry.content)
        }
      }

      if (recursionParts.length === 0) break
      const recursionBuffer = recursionParts.join("\n")
      const nextFrontier: number[] = []
      recursionPasses = step

      for (let i = 0; i < entries.length; i++) {
        if (activatedByIndex.has(i)) continue
        const entry = entries[i]
        if (entry.enabled === false) continue
        if (entry.extensions?.exclude_recursion) continue

        const delayUntilRec = entry.extensions?.delay_until_recursion
        if (typeof delayUntilRec === "number" && step < delayUntilRec) {
          continue
        }

        const stableKey = getEntryStableKey(entry, i)
        const recMatch = evaluateKeyMatch(
          entry,
          recursionBuffer,
          globalCaseSensitive,
          globalWholeWords,
        )

        if (recMatch.matched) {
          if (!passesTimedAndProbability(entry, stableKey)) continue
          const act = createActivated(entry, "recursion", recMatch.matchedKeys, step)
          activatedByIndex.set(i, { index: i, activated: act })
          nextFrontier.push(i)
        }
      }

      frontier = nextFrontier
    }
  }

  // Inclusion group resolution (`extensions.group`)
  let candidates = Array.from(activatedByIndex.values())
  const grouped = new Map<string, InternalCandidate[]>()
  const ungrouped: InternalCandidate[] = []

  for (const cand of candidates) {
    const groupName = cand.activated.entry.extensions?.group?.trim()
    if (!groupName) {
      ungrouped.push(cand)
    } else {
      const list = grouped.get(groupName) ?? []
      list.push(cand)
      grouped.set(groupName, list)
    }
  }

  const groupWinners: InternalCandidate[] = []
  for (const members of grouped.values()) {
    if (members.length === 1) {
      groupWinners.push(members[0])
      continue
    }
    const overrides = members.filter((m) => m.activated.entry.extensions?.group_override)
    if (overrides.length > 0) {
      overrides.sort((a, b) => b.activated.priority - a.activated.priority)
      groupWinners.push(overrides[0])
      continue
    }
    // Weighted selection using group_weight (default 100)
    const totalWeight = members.reduce(
      (sum, m) => sum + Math.max(1, m.activated.entry.extensions?.group_weight ?? 100),
      0,
    )
    let roll = random() * totalWeight
    let picked = members[0]
    for (const m of members) {
      roll -= Math.max(1, m.activated.entry.extensions?.group_weight ?? 100)
      if (roll <= 0) {
        picked = m
        break
      }
    }
    groupWinners.push(picked)
  }

  candidates = [...ungrouped, ...groupWinners]

  // Token budget enforcement (highest priority / constant / ignore_budget retained first)
  const budgetSkipped: CharacterBookEntry[] = []
  let keptCandidates: InternalCandidate[] = []
  let totalTokensUsed = 0

  if (tokenBudget > 0) {
    const budgetSorted = [...candidates].sort((a, b) => {
      const aIgnore = a.activated.entry.extensions?.ignore_budget ? 1 : 0
      const bIgnore = b.activated.entry.extensions?.ignore_budget ? 1 : 0
      if (aIgnore !== bIgnore) return bIgnore - aIgnore

      const aConst = a.activated.entry.constant ? 1 : 0
      const bConst = b.activated.entry.constant ? 1 : 0
      if (aConst !== bConst) return bConst - aConst

      if (a.activated.priority !== b.activated.priority) {
        return b.activated.priority - a.activated.priority
      }
      return a.index - b.index
    })

    for (const cand of budgetSorted) {
      const ignoreBudget = Boolean(cand.activated.entry.extensions?.ignore_budget)
      const cost = cand.activated.estimatedTokens
      if (ignoreBudget || totalTokensUsed + cost <= tokenBudget) {
        keptCandidates.push(cand)
        if (!ignoreBudget) {
          totalTokensUsed += cost
        }
      } else {
        budgetSkipped.push(cand.activated.entry)
      }
    }
  } else {
    keptCandidates = candidates
    for (const cand of keptCandidates) {
      totalTokensUsed += cand.activated.estimatedTokens
    }
  }

  // Final deterministic sort by ascending `insertion_order` (preserving negative order & XML wrappers!)
  keptCandidates.sort((a, b) => {
    if (a.activated.insertionOrder !== b.activated.insertionOrder) {
      return a.activated.insertionOrder - b.activated.insertionOrder
    }
    return a.index - b.index
  })

  const activated = keptCandidates.map((c) => c.activated)
  const beforeChar: WorldInfoActivatedEntry[] = []
  const afterChar: WorldInfoActivatedEntry[] = []
  const anTop: WorldInfoActivatedEntry[] = []
  const anBottom: WorldInfoActivatedEntry[] = []
  const emTop: WorldInfoActivatedEntry[] = []
  const emBottom: WorldInfoActivatedEntry[] = []
  const atDepth: WorldInfoActivatedEntry[] = []
  const outlets: Record<string, WorldInfoActivatedEntry[]> = {}

  for (const item of activated) {
    switch (item.position) {
      case WorldInfoPosition.BEFORE_CHAR:
        beforeChar.push(item)
        break
      case WorldInfoPosition.AFTER_CHAR:
        afterChar.push(item)
        break
      case WorldInfoPosition.AN_TOP:
        anTop.push(item)
        break
      case WorldInfoPosition.AN_BOTTOM:
        anBottom.push(item)
        break
      case WorldInfoPosition.EM_TOP:
        emTop.push(item)
        break
      case WorldInfoPosition.EM_BOTTOM:
        emBottom.push(item)
        break
      case WorldInfoPosition.AT_DEPTH:
        atDepth.push(item)
        break
      case WorldInfoPosition.OUTLET: {
        const key = item.outletName ?? "default"
        if (!outlets[key]) outlets[key] = []
        outlets[key].push(item)
        break
      }
    }
  }

  return {
    activated,
    beforeChar,
    afterChar,
    anTop,
    anBottom,
    emTop,
    emBottom,
    atDepth,
    outlets,
    budgetSkipped,
    totalTokensUsed,
    recursionPasses,
  }
}

/**
 * Stateful wrapper around `scanWorldInfo` holding a base Lorebook / CharacterBook.
 */
export class WorldInfoEngine {
  private readonly entries: CharacterBookEntry[]
  private readonly defaultScanDepth?: number
  private readonly defaultTokenBudget?: number
  private readonly defaultRecursiveScanning?: boolean

  constructor(
    entriesOrBook:
      | CharacterBookEntry[]
      | {
          entries: CharacterBookEntry[]
          scan_depth?: number
          token_budget?: number
          recursive_scanning?: boolean
        },
  ) {
    if (Array.isArray(entriesOrBook)) {
      this.entries = entriesOrBook
    } else {
      this.entries = entriesOrBook.entries ?? []
      this.defaultScanDepth = entriesOrBook.scan_depth
      this.defaultTokenBudget = entriesOrBook.token_budget
      this.defaultRecursiveScanning = entriesOrBook.recursive_scanning
    }
  }

  scan(input: WorldInfoScanInput): WorldInfoScanResult {
    return scanWorldInfo(this.entries, {
      ...input,
      scanDepth: input.scanDepth ?? this.defaultScanDepth,
      tokenBudget: input.tokenBudget ?? this.defaultTokenBudget,
      recursiveScanning: input.recursiveScanning ?? this.defaultRecursiveScanning,
    })
  }
}
