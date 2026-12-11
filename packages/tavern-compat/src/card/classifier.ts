/**
 * OpenTrope Tavern Compatibility Engine — Card Classifier & Switch/Greeting Detector
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Distinguishes World/Ensemble Host Cards from Single Character Cards,
 * semantically classifies Lorebook entries, and extracts alternate greetings
 * and toggleable switch groups without mutating source order or structure.
 */

import type {
  AlternateGreetingOption,
  CardClassification,
  CharacterBookEntry,
  CharacterCardV3,
  LorebookEntryCategory,
  LorebookSwitchGroup,
  LorebookSwitchOption,
} from "../types.ts"

const XML_WRAPPER_RE = /^\s*<\/?[a-zA-Z0-9_\-\u4e00-\u9fff]+(?:\s+[^>]*)?>\s*$/

const SYSTEM_COMMENT_RE =
  /(\[initvar\]|initvar|变量|状态栏|状态面板|更新规则|系统提示|输出格式|格式规范|思维链|指令|模板|包裹|标签头|标签尾|占位|ooc|system\s*prompt|status\s*bar|update\s*variable|json\s*patch|wrapper|header|footer|cot)/i

const SYSTEM_CONTENT_RE =
  /(<UpdateVariable>|\[initvar\]|"op"\s*:\s*"(?:replace|add|remove)"|JSON\s*Patch|===【.*】===)/i

const STYLE_RE =
  /(文风|笔风|写作风格|叙事风格|描写风格|语调|节奏|禁词|人称|视角|口风|行文|writing\s*style|prose\s*style|narrative\s*style|tone|pacing|pov|style\s*guide)/i

const FACTION_RE =
  /(势力|宗门|门派|家族|组织|阵营|帝国|王国|王朝|商会|公会|学院|军团|帮派|派系|教派|机构|联盟|朝廷|faction|guild|sect|clan|empire|kingdom|organization|house|alliance|academy)/i

const EVENT_RE =
  /(事件|剧情|主线|支线|任务|节点|阶段|年表|时间线|历史事件|危机|结局|开局|路线|周目|触发事件|event|quest|story\s*arc|timeline|plot|route|milestone|ending|trigger)/i

const CHARACTER_COMMENT_RE =
  /(角色|人物|女主|男主|主角|配角|反派|同伴|队友|npc|character|companion|protagonist|antagonist|heroine|villain|profile)/i

const CHARACTER_BODY_FIELDS_RE =
  /(?:姓名|性别|年龄|外貌|性格|身世|身份|好感|特长|弱点|台词|口癖|name|gender|age|appearance|personality|background)\s*[：:]/gi

const RULE_RE =
  /(世界观|规则|设定|体系|境界|功法|魔法|法则|地理|地图|货币|经济|机制|判定|道具|物品|技能|常识|禁忌|背景|生态|world|lore|rule|setting|magic|cultivation|geography|economy|currency|mechanics|item|law|realm)/i

export function isXmlWrapperEntry(entry: CharacterBookEntry): boolean {
  const trimmed = entry.content.trim()
  if (!trimmed) return false
  return XML_WRAPPER_RE.test(trimmed)
}

export function isInitVarEntry(entry: CharacterBookEntry): boolean {
  const comment = (entry.comment ?? entry.name ?? "").toLowerCase()
  const content = entry.content.toLowerCase()
  return comment.includes("[initvar]") || content.includes("[initvar]")
}

export function hasEjsSyntax(content: string): boolean {
  return /<%[_=\-#]?[\s\S]*?[_-]?%>/.test(content)
}

/**
 * Semantically classify a Lorebook entry into one of the six OpenTrope
 * projection categories: `character | faction | rule | style | event | system`.
 */
export function classifyLorebookEntry(
  entry: CharacterBookEntry,
): LorebookEntryCategory {
  const comment = `${entry.comment ?? ""} ${entry.name ?? ""}`.trim()
  const content = entry.content ?? ""
  const keysText = (entry.keys ?? []).join(" ")

  // 1. Structural & runtime system entries first
  if (isInitVarEntry(entry) || isXmlWrapperEntry(entry)) {
    return "system"
  }
  if (SYSTEM_COMMENT_RE.test(comment) || SYSTEM_CONTENT_RE.test(content)) {
    return "system"
  }

  // 2. Writing style & prose guides
  if (STYLE_RE.test(comment) || (STYLE_RE.test(content.slice(0, 300)) && !CHARACTER_COMMENT_RE.test(comment))) {
    return "style"
  }

  // 3. Explicit character cues or structured character sheet fields
  const charFieldMatches = content.match(CHARACTER_BODY_FIELDS_RE)
  if (
    CHARACTER_COMMENT_RE.test(comment) ||
    (charFieldMatches && charFieldMatches.length >= 2)
  ) {
    return "character"
  }

  // 4. Factions / organizations
  if (FACTION_RE.test(comment) || FACTION_RE.test(keysText)) {
    return "faction"
  }

  // 5. Events / quests / conditional EJS story beats
  if (
    EVENT_RE.test(comment) ||
    (hasEjsSyntax(content) && /天数|阶段|章节|好感|day|stage|chapter|event/i.test(content))
  ) {
    return "event"
  }

  // 6. World rules / lore / mechanics
  if (RULE_RE.test(comment) || RULE_RE.test(content.slice(0, 400))) {
    return "rule"
  }

  // 7. Single-field character sheet fallback
  if (charFieldMatches && charFieldMatches.length === 1) {
    return "character"
  }

  // Default general lore falls under world rules
  return "rule"
}

/**
 * Classify a CCv3 Character Card as either a `world_ensemble_host`
 * (World/Ensemble Host Card packing multiple characters, factions, rules,
 * styles, or events inside `character_book`) or a `single_character` card.
 */
export function classifyCard(card: CharacterCardV3): CardClassification {
  const data = card.data
  const entries = data.character_book?.entries ?? []
  const categoryCounts: Record<LorebookEntryCategory, number> = {
    character: 0,
    faction: 0,
    rule: 0,
    style: 0,
    event: 0,
    system: 0,
  }

  let hasNegativeInsertionOrders = false
  let hasXmlWrappers = false
  let hasEjsTemplates = false
  let hasInitVar = false

  for (const entry of entries) {
    const cat = classifyLorebookEntry(entry)
    categoryCounts[cat] += 1
    if (entry.insertion_order < 0) hasNegativeInsertionOrders = true
    if (isXmlWrapperEntry(entry)) hasXmlWrappers = true
    if (hasEjsSyntax(entry.content)) hasEjsTemplates = true
    if (isInitVarEntry(entry)) hasInitVar = true
  }

  const signals: string[] = []
  let score = 0

  if (entries.length >= 20) {
    score += 3.5
    signals.push(`large_lorebook:${entries.length}`)
  } else if (entries.length >= 10) {
    score += 2.0
    signals.push(`medium_lorebook:${entries.length}`)
  }

  const coreProfileLength =
    data.description.trim().length +
    data.personality.trim().length +
    data.scenario.trim().length

  if (coreProfileLength < 200 && entries.length >= 5) {
    score += 3.0
    signals.push("lorebook_centric_host_shell")
  }

  if (categoryCounts.character >= 3) {
    score += 2.5
    signals.push(`ensemble_characters:${categoryCounts.character}`)
  } else if (categoryCounts.character >= 2) {
    score += 1.0
    signals.push(`multi_characters:${categoryCounts.character}`)
  }

  const distinctCategories = Object.values(categoryCounts).filter((c) => c > 0).length
  if (distinctCategories >= 3 && entries.length >= 6) {
    score += 2.0
    signals.push(`multi_domain_categories:${distinctCategories}`)
  }

  if (hasNegativeInsertionOrders) {
    score += 1.5
    signals.push("negative_insertion_order")
  }
  if (hasXmlWrappers) {
    score += 1.5
    signals.push("xml_wrapper_entries")
  }
  if (hasEjsTemplates) {
    score += 1.5
    signals.push("ejs_dynamic_lorebook")
  }
  if (hasInitVar) {
    score += 1.0
    signals.push("mvu_initvar_present")
  }

  const altCount = data.alternate_greetings?.length ?? 0
  if (altCount >= 3 && entries.length >= 5) {
    score += 1.5
    signals.push(`multi_route_greetings:${altCount}`)
  }

  // Counter-signals for classic single-character cards
  if (
    coreProfileLength >= 300 &&
    entries.length <= 8 &&
    categoryCounts.character <= 1 &&
    !hasXmlWrappers &&
    !hasEjsTemplates
  ) {
    score -= 3.0
    signals.push("focused_single_character_profile")
  }

  const kind = score >= 3.0 ? "world_ensemble_host" : "single_character"
  const rawConfidence =
    kind === "world_ensemble_host"
      ? 0.55 + Math.min(0.44, (score - 2.5) * 0.08)
      : 0.55 + Math.min(0.44, (3.0 - score) * 0.08)

  return {
    kind,
    confidence: Number(Math.max(0.5, Math.min(0.99, rawConfidence)).toFixed(2)),
    signals,
    entryCount: entries.length,
    categoryCounts,
    hasNegativeInsertionOrders,
    hasXmlWrappers,
    hasEjsTemplates,
    hasInitVar,
    alternateGreetingsCount: altCount,
  }
}

/**
 * Extract primary + alternate greetings as structured onboarding options.
 */
export function detectAlternateGreetings(
  card: CharacterCardV3,
): AlternateGreetingOption[] {
  const options: AlternateGreetingOption[] = []

  const buildOption = (
    index: number,
    content: string,
    isPrimary: boolean,
  ): AlternateGreetingOption => {
    const trimmed = content.trim()
    const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? ""
    const bracketTitle = firstLine.match(/^(?:[【\[《#]+\s*)([^】\]》\n]{1,40})/)
    const label = bracketTitle
      ? bracketTitle[1].trim()
      : isPrimary
        ? "默认开局 (Primary)"
        : `分支开局 #${index}`
    const compact = trimmed.replace(/\s+/g, " ")
    const preview =
      compact.length > 120 ? `${compact.slice(0, 117)}...` : compact

    return {
      index,
      label,
      preview,
      content,
      isPrimary,
    }
  }

  if (card.data.first_mes && card.data.first_mes.trim().length > 0) {
    options.push(buildOption(0, card.data.first_mes, true))
  }

  const alts = card.data.alternate_greetings ?? []
  for (let i = 0; i < alts.length; i++) {
    const g = alts[i]
    if (typeof g === "string" && g.trim().length > 0) {
      options.push(buildOption(i + 1, g, false))
    }
  }

  return options
}

function extractSwitchPrefix(comment: string): string | null {
  const trimmed = comment.trim()
  if (!trimmed) return null
  // Bracketed prefixes like `【文风】冷峻写实`, `[Route] Empire`, `可选-轻松日常`
  const bracket = trimmed.match(/^[【\[（(]([^】\]）)]{1,16})[】\]）)]/)
  if (bracket) return bracket[1].trim()

  const dashed = trimmed.match(/^([^\s\-_:：/]{1,12})[\-_:：/]/)
  if (dashed && /(?:文风|风格|路线|模式|开关|可选|难度|结局|style|route|mode|toggle|option)/i.test(dashed[1])) {
    return dashed[1].trim()
  }
  return null
}

/**
 * Detect toggleable switch groups inside a Lorebook:
 * 1. Explicit SillyTavern `extensions.group` inclusion groups (mutually exclusive).
 * 2. Prefix-grouped optional switches (e.g., `【文风】...`, `[Route]...`, `可选-...`)
 *    or disabled optional style/event/rule toggles.
 */
export function detectSwitchGroups(
  entries: CharacterBookEntry[],
): LorebookSwitchGroup[] {
  const groups = new Map<string, LorebookSwitchGroup>()
  const assignedIds = new Set<string>()

  const getEntryId = (e: CharacterBookEntry, idx: number): number | string =>
    e.id ?? e.uid ?? idx

  // Pass 1: Explicit SillyTavern `extensions.group`
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const extGroup = e.extensions?.group?.trim()
    if (!extGroup) continue
    const entryId = getEntryId(e, i)
    const cat = classifyLorebookEntry(e)
    const key = `st-group:${extGroup}`
    let grp = groups.get(key)
    if (!grp) {
      grp = {
        groupKey: key,
        label: extGroup,
        category: cat,
        mutuallyExclusive: true,
        options: [],
      }
      groups.set(key, grp)
    }
    grp.options.push({
      entryId,
      comment: e.comment ?? e.name ?? String(entryId),
      enabled: e.enabled !== false,
      insertionOrder: e.insertion_order,
      category: cat,
    })
    assignedIds.add(String(entryId))
  }

  // Pass 2: Prefix-grouped switches (especially when at least one is disabled or style/route)
  const prefixBuckets = new Map<string, Array<{ entry: CharacterBookEntry; idx: number; cat: LorebookEntryCategory }>>()
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const entryId = getEntryId(e, i)
    if (assignedIds.has(String(entryId))) continue
    const comment = e.comment ?? e.name ?? ""
    const prefix = extractSwitchPrefix(comment)
    if (!prefix) continue
    const cat = classifyLorebookEntry(e)
    const bucket = prefixBuckets.get(prefix) ?? []
    bucket.push({ entry: e, idx: i, cat })
    prefixBuckets.set(prefix, bucket)
  }

  for (const [prefix, items] of prefixBuckets.entries()) {
    const hasDisabled = items.some((x) => x.entry.enabled === false)
    const isSwitchSemantic = /(?:文风|风格|路线|模式|开关|可选|难度|结局|style|route|mode|toggle|option)/i.test(prefix)
    if (items.length >= 2 && (hasDisabled || isSwitchSemantic)) {
      const enabledCount = items.filter((x) => x.entry.enabled !== false).length
      const options: LorebookSwitchOption[] = items.map((x) => {
        const eid = getEntryId(x.entry, x.idx)
        assignedIds.add(String(eid))
        return {
          entryId: eid,
          comment: x.entry.comment ?? x.entry.name ?? String(eid),
          enabled: x.entry.enabled !== false,
          insertionOrder: x.entry.insertion_order,
          category: x.cat,
        }
      })
      groups.set(`prefix:${prefix}`, {
        groupKey: `prefix:${prefix}`,
        label: prefix,
        category: items[0].cat,
        mutuallyExclusive: enabledCount <= 1,
        options,
      })
    }
  }

  // Pass 3: Remaining disabled optional toggles (e.g. optional style/route modules)
  const looseDisabled: LorebookSwitchOption[] = []
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const entryId = getEntryId(e, i)
    if (assignedIds.has(String(entryId))) continue
    if (e.enabled === false && !isXmlWrapperEntry(e)) {
      const cat = classifyLorebookEntry(e)
      looseDisabled.push({
        entryId,
        comment: e.comment ?? e.name ?? String(entryId),
        enabled: false,
        insertionOrder: e.insertion_order,
        category: cat,
      })
    }
  }

  if (looseDisabled.length > 0) {
    groups.set("optional:disabled-modules", {
      groupKey: "optional:disabled-modules",
      label: "可选关闭模块 (Optional Toggles)",
      category: looseDisabled[0].category,
      mutuallyExclusive: false,
      options: looseDisabled,
    })
  }

  return Array.from(groups.values())
}
