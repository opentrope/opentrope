/**
 * @opentrope/story-core — `story-import` SillyTavern Chat Importer
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Parses SillyTavern `.jsonl` (preserving full header metadata, swipes, `swipe_id`,
 * per-floor variables, and embedded `<UpdateVariable>` blocks) AND `.txt` chat
 * exports, optionally merges accompanying `.png`/`.json` Character Cards & Lorebooks
 * (or reverse-generates them from the chat transcript if missing), restores `设定/`
 * and `追踪/` floor history so the `tavern` Tab resumes seamlessly, and converts
 * chat logs into novel chapters via two explicit prose modes:
 *   - Mode 1 (`"literary_recast"` — "文学化重铸成章"): clusters fragmented RP floors,
 *     expands terse player directives, unifies POV into cohesive chapters + reverse outlines.
 *   - Mode 2 (`"clean_split"` — "原味清洗分章"): pure regex/tag/status/HTML noise stripping
 *     and chapter splitting with ZERO prose rewriting.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type {
  CharacterCardV3Document,
  LorebookDocument,
  PresetRegexScript,
  StoryStateBridge,
  TavernCompatBridge,
  VariableTree,
} from "../types.ts"
import { StackedProseCleaner } from "../pipeline/prose-cleaner.ts"
import {
  buildChapterFilePath,
  countChineseProseChars,
  ensureChapterHeading,
  padChapterNumber,
  sanitizeFileSegment,
} from "../pipeline/stream-to-disk.ts"

export type ChatImportProseMode = "literary_recast" | "clean_split"

export interface SillyTavernChatMetadata {
  userName: string
  characterName: string
  createDate?: string
  variables: VariableTree
  notePrompt?: string
  rawHeader: Record<string, unknown>
}

export interface SillyTavernChatFloor {
  floorIndex: number
  name: string
  role: "user" | "assistant" | "system"
  isUser: boolean
  isSystem: boolean
  sendDate?: string
  content: string
  swipes: string[]
  activeSwipeIndex: number
  variables?: VariableTree
  extra?: Record<string, unknown>
}

export interface ParsedSillyTavernChat {
  sourceFormat: "jsonl" | "txt"
  metadata: SillyTavernChatMetadata
  floors: SillyTavernChatFloor[]
  latestVariables: VariableTree
}

export interface ImportedChapterArtifact {
  chapterNumber: number
  chapterTitle: string
  filePath: string
  outlinePath?: string
  sourceFloorRange: [number, number]
  charCount: number
  prose: string
}

export interface SillyTavernImportOptions {
  bookTitle: string
  targetBookRoot: string
  chatContent: string
  sourceFormat: "jsonl" | "txt"
  proseMode?: ChatImportProseMode
  pov?: "first" | "third"
  protagonistName?: string
  targetCharsPerChapter?: number
  cardJson?: CharacterCardV3Document | string
  cardPngBytes?: Uint8Array
  lorebookJson?: LorebookDocument | string
  extraRegexScripts?: PresetRegexScript[]
  storyState?: StoryStateBridge
  tavernCompat?: TavernCompatBridge
  /**
   * Optional LLM recaster hook invoked in Mode 1 (`literary_recast`) per chapter cluster.
   * Receives the constructed `narrative-writer` recasting prompt & cluster floors.
   */
  narrativeWriterRecaster?: (
    prompt: string,
    clusterFloors: SillyTavernChatFloor[],
    chapterNumber: number,
  ) => Promise<{ title?: string; prose: string; outlineSummary?: string }>
}

export interface SillyTavernImportResult {
  bookTitle: string
  targetBookRoot: string
  proseMode: ChatImportProseMode
  parsedChat: ParsedSillyTavernChat
  characterCard: CharacterCardV3Document
  protagonistCard: CharacterCardV3Document
  lorebook: LorebookDocument
  cardWasReverseGenerated: boolean
  restoredFloorCount: number
  chapters: ImportedChapterArtifact[]
  volumeOutlinePath?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function mergeVariablesShallowDeep(base: VariableTree, incoming?: VariableTree): VariableTree {
  if (!incoming) return { ...base }
  const out: VariableTree = structuredClone(base)
  for (const [k, v] of Object.entries(incoming)) {
    if (isRecord(v) && isRecord(out[k])) {
      out[k] = mergeVariablesShallowDeep(out[k] as VariableTree, v as VariableTree)
    } else {
      out[k] = structuredClone(v)
    }
  }
  return out
}

/**
 * Parses a SillyTavern `.jsonl` chat export preserving header metadata,
 * `swipes`, `swipe_id`, `extra`, and per-floor/chat-level variables.
 */
export function parseSillyTavernJsonl(content: string): ParsedSillyTavernChat {
  const lines = content
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  if (lines.length === 0) {
    return {
      sourceFormat: "jsonl",
      metadata: {
        userName: "User",
        characterName: "Character",
        variables: {},
        rawHeader: {},
      },
      floors: [],
      latestVariables: {},
    }
  }

  let metadata: SillyTavernChatMetadata = {
    userName: "User",
    characterName: "Character",
    variables: {},
    rawHeader: {},
  }
  let startIdx = 0

  const firstObj = JSON.parse(lines[0]) as Record<string, unknown>
  // SillyTavern header line carries `user_name` / `character_name` / `chat_metadata` and lacks `mes`
  if (
    isRecord(firstObj) &&
    typeof firstObj.mes !== "string" &&
    ("user_name" in firstObj || "character_name" in firstObj || "chat_metadata" in firstObj)
  ) {
    const chatMeta = isRecord(firstObj.chat_metadata) ? firstObj.chat_metadata : {}
    const headerVars = isRecord(chatMeta.variables) ? (chatMeta.variables as VariableTree) : {}
    metadata = {
      userName:
        typeof firstObj.user_name === "string" && firstObj.user_name.trim()
          ? firstObj.user_name.trim()
          : "User",
      characterName:
        typeof firstObj.character_name === "string" && firstObj.character_name.trim()
          ? firstObj.character_name.trim()
          : "Character",
      createDate: typeof firstObj.create_date === "string" ? firstObj.create_date : undefined,
      variables: structuredClone(headerVars),
      notePrompt: typeof chatMeta.note_prompt === "string" ? chatMeta.note_prompt : undefined,
      rawHeader: structuredClone(firstObj),
    }
    startIdx = 1
  }

  const floors: SillyTavernChatFloor[] = []
  let latestVariables: VariableTree = structuredClone(metadata.variables)

  for (let i = startIdx; i < lines.length; i += 1) {
    const obj = JSON.parse(lines[i]) as Record<string, unknown>
    if (!isRecord(obj)) continue

    const isUser = Boolean(obj.is_user)
    const isSystem = Boolean(obj.is_system)
    const role: SillyTavernChatFloor["role"] = isSystem ? "system" : isUser ? "user" : "assistant"

    const rawSwipes = Array.isArray(obj.swipes)
      ? obj.swipes.filter((s): s is string => typeof s === "string")
      : []
    const rawMes = typeof obj.mes === "string" ? obj.mes : ""
    const swipes = rawSwipes.length > 0 ? rawSwipes : [rawMes]
    const swipeId =
      typeof obj.swipe_id === "number" && obj.swipe_id >= 0 && obj.swipe_id < swipes.length
        ? obj.swipe_id
        : 0
    const activeContent = rawMes || swipes[swipeId] || ""

    // Extract per-floor variables (`obj.variables` array indexed by swipe_id OR object OR `obj.extra.variables`)
    let floorVars: VariableTree | undefined
    if (Array.isArray(obj.variables)) {
      const candidate = obj.variables[swipeId] ?? obj.variables[0]
      if (isRecord(candidate)) floorVars = structuredClone(candidate as VariableTree)
    } else if (isRecord(obj.variables)) {
      floorVars = structuredClone(obj.variables as VariableTree)
    } else if (isRecord(obj.extra) && isRecord(obj.extra.variables)) {
      floorVars = structuredClone(obj.extra.variables as VariableTree)
    }

    if (floorVars) {
      latestVariables = mergeVariablesShallowDeep(latestVariables, floorVars)
    }

    const speaker =
      typeof obj.name === "string" && obj.name.trim()
        ? obj.name.trim()
        : isUser
          ? metadata.userName
          : metadata.characterName

    if (isUser && metadata.userName === "User") metadata.userName = speaker
    if (!isUser && !isSystem && metadata.characterName === "Character") {
      metadata.characterName = speaker
    }

    floors.push({
      floorIndex: floors.length,
      name: speaker,
      role,
      isUser,
      isSystem,
      sendDate: typeof obj.send_date === "string" ? obj.send_date : undefined,
      content: activeContent,
      swipes,
      activeSwipeIndex: swipeId,
      variables: floorVars,
      extra: isRecord(obj.extra) ? structuredClone(obj.extra) : undefined,
    })
  }

  return {
    sourceFormat: "jsonl",
    metadata,
    floors,
    latestVariables,
  }
}

/**
 * Parses a SillyTavern `.txt` exported chat log supporting `Speaker: text`,
 * `Speaker (timestamp): text`, `[timestamp] Speaker: text`, and multi-line continuations.
 */
export function parseSillyTavernTxt(
  content: string,
  hints?: { userName?: string; characterName?: string },
): ParsedSillyTavernChat {
  const lines = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n")

  const floors: SillyTavernChatFloor[] = []
  const speakerHeaderRegex =
    /^(?:\[([^\]]+)\]\s*)?([^:\n：]{1,40}?)(?:\s*\(([^)]+)\))?\s*[:：]\s*(.*)$/

  let currentSpeaker: string | null = null
  let currentDate: string | undefined
  let currentLines: string[] = []

  const flush = (): void => {
    if (!currentSpeaker) return
    const body = currentLines.join("\n").trim()
    if (!body) {
      currentSpeaker = null
      currentLines = []
      return
    }
    const lowerSpeaker = currentSpeaker.toLowerCase()
    const isSystem = lowerSpeaker === "system" || currentSpeaker === "系统" || currentSpeaker === "旁白"
    const isUser =
      !isSystem &&
      (hints?.userName
        ? currentSpeaker === hints.userName
        : lowerSpeaker === "you" || lowerSpeaker === "user" || currentSpeaker === "我" || currentSpeaker === "玩家")

    floors.push({
      floorIndex: floors.length,
      name: currentSpeaker,
      role: isSystem ? "system" : isUser ? "user" : "assistant",
      isUser,
      isSystem,
      sendDate: currentDate,
      content: body,
      swipes: [body],
      activeSwipeIndex: 0,
    })
    currentSpeaker = null
    currentDate = undefined
    currentLines = []
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (/^[-=]{3,}$/.test(trimmed)) {
      continue
    }

    const match = rawLine.match(speakerHeaderRegex)
    if (match && !rawLine.startsWith(" ") && !rawLine.startsWith("\t")) {
      const candidateName = match[2].trim()
      // Avoid mis-parsing status lines like "当前位置：青云城" inside a multi-line message
      const looksLikeStatusField =
        /^(?:时间|地点|位置|状态|生命|好感度|资产|装备|备注|任务|提示|场景|天气|章节)$/.test(
          candidateName,
        )
      if (!looksLikeStatusField) {
        flush()
        currentDate = match[1]?.trim() || match[3]?.trim() || undefined
        currentSpeaker = candidateName
        currentLines = match[4] ? [match[4]] : []
        continue
      }
    }

    if (currentSpeaker) {
      currentLines.push(rawLine)
    } else if (trimmed) {
      // Leading narrative paragraph without explicit speaker
      currentSpeaker = hints?.characterName ?? "Narrator"
      currentLines = [rawLine]
    }
  }
  flush()

  // Infer characterName & userName if not explicitly hinted
  const inferredUser =
    hints?.userName ??
    floors.find((f) => f.isUser)?.name ??
    (floors.length >= 2 ? floors[1].name : "User")
  const inferredChar =
    hints?.characterName ??
    floors.find((f) => !f.isUser && !f.isSystem)?.name ??
    "Character"

  // Re-normalize roles once userName is inferred if no explicit user speaker matched
  const hasExplicitUser = floors.some((f) => f.isUser)
  if (!hasExplicitUser && floors.length >= 2) {
    const speakerCounts = new Map<string, number>()
    for (const f of floors) {
      if (!f.isSystem) speakerCounts.set(f.name, (speakerCounts.get(f.name) ?? 0) + 1)
    }
    if (speakerCounts.size >= 2) {
      const speakers = [...speakerCounts.keys()]
      // In ST logs, floor 0 is typically greeting (assistant), floor 1 is first user message
      const guessedUser = floors[0].name === speakers[0] ? speakers[1] : speakers[0]
      for (const f of floors) {
        if (!f.isSystem && f.name === guessedUser) {
          f.isUser = true
          f.role = "user"
        }
      }
    }
  }

  const finalUserName = floors.find((f) => f.isUser)?.name ?? inferredUser
  const finalCharName = floors.find((f) => !f.isUser && !f.isSystem)?.name ?? inferredChar

  return {
    sourceFormat: "txt",
    metadata: {
      userName: finalUserName,
      characterName: finalCharName,
      variables: {},
      rawHeader: {},
    },
    floors,
    latestVariables: {},
  }
}

/**
 * Reverse-generates CCv3 Character Card, Protagonist Card, and starter Lorebook
 * directly from chat floors when the user did not supply card/lorebook files.
 */
export function reverseGenerateCardsFromChat(
  chat: ParsedSillyTavernChat,
  bookTitle: string,
): {
  characterCard: CharacterCardV3Document
  protagonistCard: CharacterCardV3Document
  lorebook: LorebookDocument
} {
  const charName = chat.metadata.characterName || "主要角色"
  const userName = chat.metadata.userName || "主角"
  const assistantFloors = chat.floors.filter((f) => f.role === "assistant")
  const userFloors = chat.floors.filter((f) => f.role === "user")

  const firstMes =
    assistantFloors[0]?.content.slice(0, 600) ?? `${charName}出现在《${bookTitle}》的开篇场景中。`
  const sampleDialogue = assistantFloors
    .slice(0, 3)
    .map((f) => `${charName}: ${f.content.slice(0, 180)}`)
    .join("\n")

  const allSpeakers = [...new Set(chat.floors.map((f) => f.name).filter(Boolean))]
  const varKeys = Object.keys(chat.latestVariables)

  const characterCard: CharacterCardV3Document = {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: charName,
      description: `由 OpenTrope story-import 从 SillyTavern 聊天记录（共 ${chat.floors.length} 楼）反向推导生成的角色档案。关联出场人物：${allSpeakers.join("、")}。`,
      personality: "基于导入聊天记录的语气与行为特征自动提炼",
      scenario: `《${bookTitle}》导入续写情境（历史已进行 ${chat.floors.length} 轮互动）`,
      first_mes: firstMes,
      mes_example: sampleDialogue,
      creator: "OpenTrope Chat Importer",
      character_version: "1.0.0",
      tags: ["imported-from-st-chat", "reverse-generated"],
      extensions: {
        opentrope: {
          version: "1.0",
          sourceBook: bookTitle,
          isOriginalAsset: true,
        },
      },
    },
  }

  const protagonistCard: CharacterCardV3Document = {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: userName,
      description: `由导入记录自动映射的主角卡（共记录 ${userFloors.length} 次玩家/主角行动指令）。`,
      personality: "由玩家在导入聊天记录中的行动选择塑造",
      scenario: `《${bookTitle}》第一主角视角`,
      first_mes: "",
      mes_example: userFloors
        .slice(0, 3)
        .map((f) => `${userName}: ${f.content.slice(0, 120)}`)
        .join("\n"),
      creator: "OpenTrope Chat Importer",
      character_version: "1.0.0",
      tags: ["protagonist", "imported-from-st-chat"],
    },
  }

  const lorebookEntries = [
    {
      id: 1,
      uid: 1,
      comment: "[system] 导入聊天状态基线",
      name: "导入聊天状态基线",
      keys: [bookTitle, charName, userName].filter(Boolean),
      content: [
        `导入来源：SillyTavern ${chat.sourceFormat.toUpperCase()} 聊天记录（${chat.floors.length} 楼）`,
        varKeys.length > 0 ? `已恢复变量域：${varKeys.join("、")}` : "变量域：默认网文变量模板",
      ].join("\n"),
      constant: true,
      insertion_order: 10,
      enabled: true,
      position: "before_char",
    },
  ]

  const lorebook: LorebookDocument = {
    name: `${bookTitle} 导入世界书`,
    description: "从 SillyTavern 聊天记录自动反推的基础世界书",
    scan_depth: 6,
    token_budget: 2048,
    recursive_scanning: true,
    entries: lorebookEntries,
  }

  return { characterCard, protagonistCard, lorebook }
}

/**
 * Clusters cleaned floors into chapter groups targeting `targetCharsPerChapter`.
 */
function clusterFloorsIntoChapters(
  cleanedFloors: Array<{ floor: SillyTavernChatFloor; cleanedText: string }>,
  targetCharsPerChapter: number,
): Array<Array<{ floor: SillyTavernChatFloor; cleanedText: string }>> {
  const nonEmpty = cleanedFloors.filter((item) => item.cleanedText.trim().length > 0)
  if (nonEmpty.length === 0) return []

  const clusters: Array<Array<{ floor: SillyTavernChatFloor; cleanedText: string }>> = []
  let current: Array<{ floor: SillyTavernChatFloor; cleanedText: string }> = []
  let currentChars = 0

  for (const item of nonEmpty) {
    const itemChars = item.cleanedText.replace(/\s+/g, "").length
    if (current.length > 0 && currentChars + itemChars > targetCharsPerChapter && currentChars >= Math.floor(targetCharsPerChapter * 0.55)) {
      clusters.push(current)
      current = []
      currentChars = 0
    }
    current.push(item)
    currentChars += itemChars
  }
  if (current.length > 0) {
    clusters.push(current)
  }
  return clusters
}

/**
 * Replaces 2nd-person `你` in narration segments outside quoted dialogue
 * (`“...”`, `「...」`, `"..."`) so character speech stays natural while narration
 * unifies cleanly to 1st or 3rd person.
 */
function replaceNarrationSecondPerson(text: string, replacement: string): string {
  const segments = text.split(/(“[^”]*”|「[^」]*」|"[^"]*")/g)
  return segments
    .map((seg, idx) => (idx % 2 === 1 ? seg : seg.replace(/你/g, replacement)))
    .join("")
}

/**
 * Deterministic fallback recaster for Mode 1 (`literary_recast`) when no LLM callback is provided:
 * expands short terse user directives and normalizes 2nd-person `你` into target POV.
 */
function deterministicRecastCluster(
  cluster: Array<{ floor: SillyTavernChatFloor; cleanedText: string }>,
  pov: "first" | "third",
  protagonistName: string,
): string {
  const paragraphs: string[] = []
  for (const { floor, cleanedText } of cluster) {
    let text = cleanedText.trim()
    if (!text) continue

    if (floor.isUser && text.length <= 40) {
      // Expand terse RP action directive (e.g., "我拔剑反击") into a smooth narrative sentence
      const cleanedAction = text.replace(/^我/, "").trim()
      const actor = pov === "first" ? "我" : protagonistName
      text = `${actor}毫不犹豫地向前踏出一步，${cleanedAction || text}，目光紧锁着对面的动静。`
    } else if (pov === "third") {
      text = replaceNarrationSecondPerson(text, protagonistName)
    } else if (pov === "first") {
      text = replaceNarrationSecondPerson(text, "我")
    }
    paragraphs.push(text)
  }
  return paragraphs.join("\n")
}

export class SillyTavernChatImporter {
  private readonly cleaner: StackedProseCleaner

  constructor(cleaner?: StackedProseCleaner) {
    this.cleaner = cleaner ?? new StackedProseCleaner()
  }

  parse(
    content: string,
    format: "jsonl" | "txt",
    hints?: { userName?: string; characterName?: string },
  ): ParsedSillyTavernChat {
    return format === "jsonl"
      ? parseSillyTavernJsonl(content)
      : parseSillyTavernTxt(content, hints)
  }

  async importChat(options: SillyTavernImportOptions): Promise<SillyTavernImportResult> {
    const proseMode: ChatImportProseMode = options.proseMode ?? "literary_recast"
    const targetChars = options.targetCharsPerChapter ?? 2500
    const pov = options.pov ?? "third"

    // 1. Parse chat log
    const parsedChat = this.parse(options.chatContent, options.sourceFormat, {
      userName: options.protagonistName,
    })

    // 2. Resolve Character Card & Lorebook (from supplied PNG/JSON, or reverse-generate)
    let suppliedCard: CharacterCardV3Document | null = null
    if (options.cardPngBytes && options.tavernCompat?.decodeCardFromPng) {
      suppliedCard = options.tavernCompat.decodeCardFromPng(options.cardPngBytes)
    } else if (options.cardJson) {
      const rawCard =
        typeof options.cardJson === "string" ? JSON.parse(options.cardJson) : options.cardJson
      suppliedCard = options.tavernCompat?.decodeCardFromJson
        ? options.tavernCompat.decodeCardFromJson(rawCard)
        : (rawCard as CharacterCardV3Document)
    }

    let suppliedLorebook: LorebookDocument | null = null
    if (options.lorebookJson) {
      suppliedLorebook = (
        typeof options.lorebookJson === "string"
          ? JSON.parse(options.lorebookJson)
          : options.lorebookJson
      ) as LorebookDocument
    } else if (suppliedCard?.data.character_book) {
      suppliedLorebook = suppliedCard.data.character_book
    }

    const reversed = reverseGenerateCardsFromChat(parsedChat, options.bookTitle)
    const cardWasReverseGenerated = !suppliedCard
    const characterCard = suppliedCard ?? reversed.characterCard
    const protagonistCard = reversed.protagonistCard
    const lorebook = suppliedLorebook ?? reversed.lorebook

    const protagonistName =
      options.protagonistName ?? protagonistCard.data.name ?? parsedChat.metadata.userName ?? "主角"

    // 3. Create standard OpenTrope workspace directories & write `设定/` assets
    const root = options.targetBookRoot
    for (const sub of ["设定/角色", "设定/世界观", "设定/预设", "大纲", "正文", "追踪/branches", ".opentrope"]) {
      fs.mkdirSync(path.join(root, sub), { recursive: true })
    }

    const safeChar = sanitizeFileSegment(characterCard.data.name) || "character"
    fs.writeFileSync(
      path.join(root, "设定/角色", `${safeChar}.card.json`),
      `${JSON.stringify(characterCard, null, 2)}\n`,
      "utf-8",
    )
    fs.writeFileSync(
      path.join(root, "设定/角色", `${safeChar}.md`),
      `# ${characterCard.data.name}\n\n${characterCard.data.description}\n`,
      "utf-8",
    )
    fs.writeFileSync(
      path.join(root, "设定/主角.card.json"),
      `${JSON.stringify(protagonistCard, null, 2)}\n`,
      "utf-8",
    )
    fs.writeFileSync(
      path.join(root, "设定/世界观", `${sanitizeFileSegment(options.bookTitle) || "imported"}.lorebook.json`),
      `${JSON.stringify(lorebook, null, 2)}\n`,
      "utf-8",
    )
    fs.writeFileSync(
      path.join(root, "设定/题材定位.md"),
      [
        `# 题材定位：《${options.bookTitle}》`,
        "",
        `- 导入来源：SillyTavern ${options.sourceFormat.toUpperCase()} 聊天记录（${parsedChat.floors.length} 楼）`,
        `- 正文转化模式：${proseMode === "literary_recast" ? "文学化重铸成章" : "原味清洗分章"}`,
        `- 视角设定：${pov === "first" ? "第一人称" : "第三人称"}（主角：${protagonistName}）`,
        "",
      ].join("\n"),
      "utf-8",
    )

    // 4. Restore full floor history + swipes + variables into `@opentrope/story-state`
    // so switching to `tavern` Tab immediately resumes from the latest floor.
    let restoredFloorCount = 0
    if (options.storyState) {
      for (const floor of parsedChat.floors) {
        await options.storyState.appendFloor("main", {
          role: floor.role,
          speaker: floor.name,
          content: floor.content,
          swipes: floor.swipes,
          activeSwipeIndex: floor.activeSwipeIndex,
          variables: floor.variables,
        })
        restoredFloorCount += 1
      }
    } else {
      // Persist portable floor archive & current variables JSON under `追踪/` when no DB adapter injected
      fs.writeFileSync(
        path.join(root, "追踪", "variables.current.json"),
        `${JSON.stringify(parsedChat.latestVariables, null, 2)}\n`,
        "utf-8",
      )
      fs.writeFileSync(
        path.join(root, "追踪", "branches", "imported_floors.json"),
        `${JSON.stringify(parsedChat.floors, null, 2)}\n`,
        "utf-8",
      )
      restoredFloorCount = parsedChat.floors.length
    }

    // 5. Clean every floor using stacked Card + extra regex scripts & strip thinking/status/HTML noise
    const regexScripts: PresetRegexScript[] = [
      ...(characterCard.data.extensions?.regex_scripts ?? []),
      ...(options.extraRegexScripts ?? []),
    ]

    const cleanedFloors = parsedChat.floors
      .filter((f) => !f.isSystem)
      .map((floor) => {
        const cleaned = this.cleaner.clean(floor.content, {
          mode: "write",
          cardRegexScripts: regexScripts,
          stripThinking: true,
          stripInlineVariableTags: true,
          stripLegacyStatusBlocks: true,
          stripFrontendHtml: true,
          normalizeParagraphBreaks: true,
          tavernCompat: options.tavernCompat,
        })
        return { floor, cleanedText: cleaned.cleanedProse }
      })

    // 6. Cluster & emit chapters according to selected Prose Mode
    const clusters = clusterFloorsIntoChapters(cleanedFloors, targetChars)
    const chapters: ImportedChapterArtifact[] = []
    const volumeOutlineLines: string[] = [
      `# 第1卷卷纲：《${options.bookTitle}》（酒馆聊天逆向导入）`,
      "",
    ]

    for (let idx = 0; idx < clusters.length; idx += 1) {
      const chapterNumber = idx + 1
      const cluster = clusters[idx]
      const fromFloor = cluster[0].floor.floorIndex
      const toFloor = cluster[cluster.length - 1].floor.floorIndex

      let chapterTitle = `第${chapterNumber}章导入节选`
      let proseBody: string
      let outlineSummary: string | undefined

      if (proseMode === "literary_recast") {
        const transcript = cluster
          .map((c) => `[Floor ${c.floor.floorIndex} | ${c.floor.name} (${c.floor.role})]\n${c.cleanedText}`)
          .join("\n\n")
        const recastPrompt = [
          `请将以下 SillyTavern 聊天楼层（第 ${fromFloor}–${toFloor} 楼）以「文学化重铸成章」模式改写为第${chapterNumber}章正式小说正文：`,
          `- 视角要求：${pov === "first" ? "统一第一人称「我」" : `统一第三人称，主角名「${protagonistName}」，消除第二人称「你」`}`,
          "- 将玩家简短行动指令自然扩写为具象场景动作、感官细节与心理博弈；",
          "- 保持全部既定剧情事件与人物性格不变，输出连贯有网感的章节正文。",
          "",
          transcript,
        ].join("\n")

        if (options.narrativeWriterRecaster) {
          const recasted = await options.narrativeWriterRecaster(
            recastPrompt,
            cluster.map((c) => c.floor),
            chapterNumber,
          )
          proseBody = recasted.prose
          if (recasted.title?.trim()) chapterTitle = recasted.title.trim()
          outlineSummary = recasted.outlineSummary
        } else {
          chapterTitle = `初入局中_${chapterNumber}`
          proseBody = deterministicRecastCluster(cluster, pov, protagonistName)
        }
      } else {
        // Mode 2 (`clean_split` — "原味清洗分章"): ZERO prose rewriting, verbatim cleaned concatenation
        chapterTitle = `原味分章_${chapterNumber}`
        proseBody = cluster.map((c) => c.cleanedText).join("\n")
      }

      const finalChapterMd = ensureChapterHeading(proseBody, chapterNumber, chapterTitle)
      const chapterPath = buildChapterFilePath(root, chapterNumber, chapterTitle)
      fs.writeFileSync(chapterPath, finalChapterMd, "utf-8")

      let outlinePath: string | undefined
      if (proseMode === "literary_recast") {
        outlinePath = path.join(root, "大纲", `细纲_第${padChapterNumber(chapterNumber)}章.md`)
        const summaryLine =
          outlineSummary ??
          `由导入楼层 ${fromFloor}–${toFloor} 重铸，共涵盖 ${cluster.length} 轮角色互动。`
        const outlineMd = [
          `# 第${chapterNumber}章细纲：${chapterTitle}`,
          "",
          `- 来源楼层：Floor ${fromFloor}–${toFloor}`,
          `- 核心事件：${summaryLine}`,
          `- 涉及角色：${[...new Set(cluster.map((c) => c.floor.name))].join("、")}`,
          "",
        ].join("\n")
        fs.writeFileSync(outlinePath, outlineMd, "utf-8")
        volumeOutlineLines.push(`- 第${chapterNumber}章《${chapterTitle}》：${summaryLine}`)
      }

      if (options.storyState) {
        await options.storyState.commitChapterSnapshot({
          chapterNumber,
          chapterTitle,
          filePath: chapterPath,
          prose: finalChapterMd,
          variables: idx === clusters.length - 1 ? parsedChat.latestVariables : undefined,
        })
      }

      chapters.push({
        chapterNumber,
        chapterTitle,
        filePath: chapterPath,
        outlinePath,
        sourceFloorRange: [fromFloor, toFloor],
        charCount: countChineseProseChars(finalChapterMd),
        prose: finalChapterMd,
      })
    }

    let volumeOutlinePath: string | undefined
    if (proseMode === "literary_recast" && chapters.length > 0) {
      volumeOutlinePath = path.join(root, "大纲", "卷纲_第1卷.md")
      fs.writeFileSync(volumeOutlinePath, `${volumeOutlineLines.join("\n")}\n`, "utf-8")
    }

    return {
      bookTitle: options.bookTitle,
      targetBookRoot: root,
      proseMode,
      parsedChat,
      characterCard,
      protagonistCard,
      lorebook,
      cardWasReverseGenerated,
      restoredFloorCount,
      chapters,
      volumeOutlinePath,
    }
  }
}
