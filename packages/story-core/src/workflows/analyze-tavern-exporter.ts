/**
 * @opentrope/story-core — Dual-Layer `story-long-analyze` Tavern Exporter
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Exports `拆文库/{书名}/tavern/` containing BOTH layers in one unified bundle:
 *   Layer 1 (Playable Original-Book Assets):
 *     - Named CCv3 Character Cards (`{角色名}.card.json` + ensemble host card)
 *     - Original-Book Keyword Lorebook (`{书名}.lorebook.json`)
 *     - Book Style Preset (`{书名}.style.preset.json`)
 *   Layer 2 (Anonymized Prototype Layer):
 *     - `data.extensions.opentrope.archetype` embedded inside every exported card,
 *       with all copyrighted proper nouns replaced by abstract role/entity tokens
 *       (`{{PROTAGONIST}}`, `{{CHARACTER_2}}`, `{{FACTION_1}}`, etc.).
 *
 * Mount policy (`resolveAnalyzeMount`):
 *   - `projectType: "original"` (default for `story-long-write`): mounts ONLY
 *     anonymized archetypes + style rhythm directives (zero original proper nouns).
 *   - `projectType: "fanfic" | "sequel"`: mounts playable original named cards
 *     and full original Lorebook.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type {
  CharacterCardV3Document,
  LorebookDocument,
  LorebookEntryRecord,
  OpenTropeArchetypeExtension,
  TavernPresetDocument,
} from "../types.ts"
import { sanitizeFileSegment } from "../pipeline/stream-to-disk.ts"

export interface AnalyzedCharacterInput {
  name: string
  aliases?: string[]
  roleSlot: string
  isProtagonist?: boolean
  description: string
  personality: string
  motivationChain: string[]
  speechStyle?: string
  speechTaboos?: string[]
  characterArc?: string
  openingGreeting?: string
  exampleDialogue?: string
  conflictHooks?: string[]
  payoffMechanisms?: string[]
  relationships?: Array<{
    targetName: string
    tensionType: string
    arcProgression: string
  }>
}

export interface AnalyzedWorldEntryInput {
  title: string
  category: "faction" | "rule" | "location" | "system" | "event" | "style"
  keys: string[]
  content: string
  constant?: boolean
  insertionOrder?: number
}

export interface AnalyzedStyleProfileInput {
  pov: "first" | "third" | "mixed"
  pacingNotes: string
  dialogueRatioNotes?: string
  paragraphRhythm?: string
  signatureDirectives: string[]
  tabooList?: string[]
  recommendedTemperature?: number
}

export interface AnalyzedBookBundle {
  bookTitle: string
  genre: string
  platform?: string
  corePremise: string
  worldOverview: string
  characters: AnalyzedCharacterInput[]
  worldEntries: AnalyzedWorldEntryInput[]
  styleProfile: AnalyzedStyleProfileInput
  properNounsToAnonymize?: string[]
}

export interface TavernExportManifest {
  version: "1.0"
  bookTitle: string
  genre: string
  exportedAt: string
  hostCardFile: string
  characterCardFiles: string[]
  lorebookFile: string
  stylePresetFile: string
  archetypesSummary: Array<{
    roleSlot: string
    cardFile: string
    conflictHooksCount: number
    payoffMechanismsCount: number
  }>
}

export interface DualLayerExportResult {
  tavernDir: string
  manifestPath: string
  manifest: TavernExportManifest
  hostCard: CharacterCardV3Document
  characterCards: CharacterCardV3Document[]
  lorebook: LorebookDocument
  stylePreset: TavernPresetDocument
  writtenFiles: string[]
}

export type MountProjectType = "original" | "fanfic" | "sequel"

export interface ResolvedAnalyzeMount {
  projectType: MountProjectType
  mountedOriginalCards: CharacterCardV3Document[]
  mountedOriginalLorebook: LorebookDocument | null
  mountedArchetypes: OpenTropeArchetypeExtension[]
  mountedStylePreset: TavernPresetDocument | null
  anonymizedStyleDirectives: string[]
}

interface ReplacementPair {
  literal: string
  token: string
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function buildAnonymizationDictionary(bundle: AnalyzedBookBundle): {
  pairs: ReplacementPair[]
  charSlotByName: Map<string, string>
} {
  const pairs: ReplacementPair[] = []
  const charSlotByName = new Map<string, string>()

  if (bundle.bookTitle.trim()) {
    pairs.push({ literal: bundle.bookTitle.trim(), token: "{{BOOK_TITLE}}" })
  }

  let charCounter = 0
  for (const ch of bundle.characters) {
    charCounter += 1
    const token = ch.isProtagonist ? "{{PROTAGONIST}}" : `{{CHARACTER_${charCounter}}}`
    charSlotByName.set(ch.name, token)
    if (ch.name.trim()) {
      pairs.push({ literal: ch.name.trim(), token })
    }
    for (const alias of ch.aliases ?? []) {
      if (alias.trim()) {
        pairs.push({ literal: alias.trim(), token })
        charSlotByName.set(alias.trim(), token)
      }
    }
  }

  let factionCounter = 0
  let termCounter = 0
  for (const entry of bundle.worldEntries) {
    const token =
      entry.category === "faction"
        ? `{{FACTION_${++factionCounter}}}`
        : `{{WORLD_TERM_${++termCounter}}}`
    if (entry.title.trim()) {
      pairs.push({ literal: entry.title.trim(), token })
    }
    for (const key of entry.keys) {
      if (key.trim().length >= 2) {
        pairs.push({ literal: key.trim(), token })
      }
    }
  }

  let customCounter = 0
  for (const extra of bundle.properNounsToAnonymize ?? []) {
    if (extra.trim()) {
      pairs.push({ literal: extra.trim(), token: `{{ENTITY_${++customCounter}}}` })
    }
  }

  // Sort longest literal first so multi-char names are replaced before substrings
  const deduped = new Map<string, string>()
  for (const p of pairs) {
    if (!deduped.has(p.literal)) {
      deduped.set(p.literal, p.token)
    }
  }
  const sorted = [...deduped.entries()]
    .map(([literal, token]) => ({ literal, token }))
    .sort((a, b) => b.literal.length - a.literal.length)

  return { pairs: sorted, charSlotByName }
}

export function anonymizeTextWithPairs(text: string, pairs: ReplacementPair[]): string {
  let result = text
  for (const { literal, token } of pairs) {
    if (!literal) continue
    result = result.replace(new RegExp(escapeRegExp(literal), "g"), token)
  }
  return result
}

function buildArchetypeExtension(
  ch: AnalyzedCharacterInput,
  bundle: AnalyzedBookBundle,
  pairs: ReplacementPair[],
  charSlotByName: Map<string, string>,
): OpenTropeArchetypeExtension {
  const clean = (s: string): string => anonymizeTextWithPairs(s, pairs)
  const traits = ch.personality
    .split(/[，、；,;\n]/)
    .map((t) => clean(t.trim()))
    .filter(Boolean)

  return {
    anonymized: true,
    sourceGenre: bundle.genre,
    roleSlot: clean(ch.roleSlot),
    personalityTraits: traits.length > 0 ? traits : ["核心驱动型人格"],
    motivationChain: ch.motivationChain.map(clean),
    speechStyleTag: ch.speechStyle ? clean(ch.speechStyle) : undefined,
    conflictHooks: (ch.conflictHooks ?? []).map(clean),
    payoffMechanisms: (ch.payoffMechanisms ?? []).map(clean),
    relationshipDynamics: (ch.relationships ?? []).map((rel) => ({
      targetSlot: charSlotByName.get(rel.targetName) ?? clean(rel.targetName),
      tensionType: clean(rel.tensionType),
      arcProgression: clean(rel.arcProgression),
    })),
    tabooList: (ch.speechTaboos ?? []).map(clean),
    anonymizationMapVersion: "1.0",
  }
}

function buildLorebookFromBundle(bundle: AnalyzedBookBundle): LorebookDocument {
  const entries: LorebookEntryRecord[] = []
  let uid = 1

  // World entries from analysis
  for (let i = 0; i < bundle.worldEntries.length; i += 1) {
    const src = bundle.worldEntries[i]
    entries.push({
      id: uid,
      uid: uid,
      comment: `[${src.category}] ${src.title}`,
      name: src.title,
      keys: src.keys.length > 0 ? [...src.keys] : [src.title],
      secondary_keys: [],
      content: src.content,
      constant: src.constant ?? src.category === "rule",
      selective: false,
      selectiveLogic: 0,
      insertion_order: src.insertionOrder ?? 100 + i * 10,
      enabled: true,
      position: src.category === "style" ? "after_char" : "before_char",
      extensions: {
        opentrope_category: src.category,
      },
    })
    uid += 1
  }

  // Character keyword entries so ensemble RP dynamically recalls side cast
  for (let i = 0; i < bundle.characters.length; i += 1) {
    const ch = bundle.characters[i]
    const keys = [ch.name, ...(ch.aliases ?? [])].filter(Boolean)
    entries.push({
      id: uid,
      uid: uid,
      comment: `[character] ${ch.name}`,
      name: ch.name,
      keys,
      secondary_keys: [],
      content: [
        `【角色：${ch.name}（${ch.roleSlot}）】`,
        ch.description,
        `性格：${ch.personality}`,
        ch.speechStyle ? `说话风格：${ch.speechStyle}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      constant: false,
      selective: false,
      selectiveLogic: 0,
      insertion_order: 200 + i * 10,
      enabled: true,
      position: "after_char",
      extensions: {
        opentrope_category: "character",
      },
    })
    uid += 1
  }

  return {
    name: `${bundle.bookTitle} 世界书`,
    description: `由 OpenTrope story-long-analyze 拆文生成的原书关键词世界书（${bundle.genre}）`,
    scan_depth: 6,
    token_budget: 2048,
    recursive_scanning: true,
    entries,
  }
}

function buildStylePresetFromBundle(
  bundle: AnalyzedBookBundle,
  pairs: ReplacementPair[],
): TavernPresetDocument {
  const sp = bundle.styleProfile
  const anonymizedDirectives = sp.signatureDirectives.map((d) => anonymizeTextWithPairs(d, pairs))
  const stylePromptText = [
    `【叙事风格锚点（源自 ${bundle.genre} 对标拆解）】`,
    `- 叙事视角：${sp.pov === "first" ? "第一人称" : sp.pov === "third" ? "第三人称紧跟主角" : "多视角切镜"}`,
    `- 节奏控制：${anonymizeTextWithPairs(sp.pacingNotes, pairs)}`,
    sp.paragraphRhythm ? `- 段落呼吸：${anonymizeTextWithPairs(sp.paragraphRhythm, pairs)}` : "",
    sp.dialogueRatioNotes
      ? `- 对话密度：${anonymizeTextWithPairs(sp.dialogueRatioNotes, pairs)}`
      : "",
    ...anonymizedDirectives.map((d) => `- 核心笔法：${d}`),
    ...(sp.tabooList ?? []).map((t) => `- 禁用项：${anonymizeTextWithPairs(t, pairs)}`),
  ]
    .filter(Boolean)
    .join("\n")

  const prompts = [
    {
      identifier: "main",
      name: "Core Writing System",
      role: "system" as const,
      system_prompt: true,
      content: `你是擅长《${bundle.genre}》题材的叙事创作者，严格遵循下方文风节奏与角色动机推进剧情。`,
      enabled: true,
    },
    {
      identifier: "worldInfoBefore",
      name: "World Info (before)",
      marker: true,
      enabled: true,
    },
    {
      identifier: "charDescription",
      name: "Char Description",
      marker: true,
      enabled: true,
    },
    {
      identifier: "scenario",
      name: "Scenario",
      marker: true,
      enabled: true,
    },
    {
      identifier: "worldInfoAfter",
      name: "World Info (after)",
      marker: true,
      enabled: true,
    },
    {
      identifier: "opentrope_style_anchor",
      name: "OpenTrope Analyzed Style Anchor",
      role: "system" as const,
      content: stylePromptText,
      enabled: true,
    },
    {
      identifier: "chatHistory",
      name: "Chat History",
      marker: true,
      enabled: true,
    },
  ]

  return {
    name: `${bundle.bookTitle} 文风预设`,
    temperature: sp.recommendedTemperature ?? 0.9,
    top_p: 0.95,
    openai_max_tokens: 4096,
    squash_system_messages: false,
    prompts,
    prompt_order: [
      {
        character_id: 100001,
        order: prompts.map((p) => ({ identifier: p.identifier, enabled: true })),
      },
    ],
    extensions: {
      regex_scripts: [],
      opentrope_anonymized_directives: anonymizedDirectives,
    },
  }
}

export class AnalyzeTavernExporter {
  /**
   * Exports dual-layer original playable Tavern assets + anonymized `extensions.opentrope.archetype`
   * prototypes under `{analysisDir}/tavern/`.
   */
  exportDualLayer(bundle: AnalyzedBookBundle, analysisDir: string): DualLayerExportResult {
    const tavernDir = path.join(analysisDir, "tavern")
    fs.mkdirSync(tavernDir, { recursive: true })

    const { pairs, charSlotByName } = buildAnonymizationDictionary(bundle)
    const lorebook = buildLorebookFromBundle(bundle)
    const stylePreset = buildStylePresetFromBundle(bundle, pairs)

    const writtenFiles: string[] = []
    const characterCards: CharacterCardV3Document[] = []
    const characterCardFiles: string[] = []
    const archetypesSummary: TavernExportManifest["archetypesSummary"] = []

    // 1. Export individual named CCv3 cards (with embedded anonymized archetype layer)
    for (const ch of bundle.characters) {
      const archetype = buildArchetypeExtension(ch, bundle, pairs, charSlotByName)
      const card: CharacterCardV3Document = {
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: ch.name,
          description: ch.description,
          personality: ch.personality,
          scenario: bundle.corePremise,
          first_mes:
            ch.openingGreeting ??
            `${ch.name}停下脚步，目光扫过眼前的局势，空气里弥漫着一触即发的暗流。`,
          mes_example: ch.exampleDialogue ?? "",
          creator_notes: `由 OpenTrope story-long-analyze 从《${bundle.bookTitle}》自动提取生成`,
          tags: [bundle.genre, ch.roleSlot, "opentrope-analyzed"],
          creator: "OpenTrope Analyze Exporter",
          character_version: "1.0.0",
          extensions: {
            opentrope: {
              version: "1.0",
              sourceBook: bundle.bookTitle,
              isOriginalAsset: true,
              tropeTags: [bundle.genre, ch.roleSlot],
              characterArc: ch.characterArc,
              speechTaboos: ch.speechTaboos,
              archetype,
            },
          },
        },
      }

      const fileName = `${sanitizeFileSegment(ch.name) || "character"}.card.json`
      const filePath = path.join(tavernDir, fileName)
      fs.writeFileSync(filePath, `${JSON.stringify(card, null, 2)}\n`, "utf-8")
      characterCards.push(card)
      characterCardFiles.push(fileName)
      writtenFiles.push(filePath)
      archetypesSummary.push({
        roleSlot: archetype.roleSlot,
        cardFile: fileName,
        conflictHooksCount: archetype.conflictHooks.length,
        payoffMechanismsCount: archetype.payoffMechanisms.length,
      })
    }

    // 2. Export playable World/Ensemble Host Card embedding the full book Lorebook
    const primaryArchetype = characterCards[0]?.data.extensions?.opentrope?.archetype
    const hostCard: CharacterCardV3Document = {
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: {
        name: `${bundle.bookTitle}（世界总控）`,
        description: bundle.worldOverview,
        personality: `题材基调：${bundle.genre}`,
        scenario: bundle.corePremise,
        first_mes:
          bundle.characters[0]?.openingGreeting ??
          `欢迎进入《${bundle.bookTitle}》的叙事世界。${bundle.corePremise}`,
        mes_example: "",
        alternate_greetings: bundle.characters
          .slice(1, 4)
          .map((c) => c.openingGreeting)
          .filter((g): g is string => Boolean(g)),
        tags: [bundle.genre, "world-ensemble-host", "opentrope-analyzed"],
        creator: "OpenTrope Analyze Exporter",
        character_version: "1.0.0",
        character_book: lorebook,
        extensions: {
          opentrope: {
            version: "1.0",
            sourceBook: bundle.bookTitle,
            isOriginalAsset: true,
            tropeTags: [bundle.genre],
            archetype: primaryArchetype,
          },
        },
      },
    }

    const safeBook = sanitizeFileSegment(bundle.bookTitle) || "analyzed_book"
    const hostCardFile = `${safeBook}_世界总控.card.json`
    const lorebookFile = `${safeBook}.lorebook.json`
    const stylePresetFile = `${safeBook}.style.preset.json`

    const hostCardPath = path.join(tavernDir, hostCardFile)
    const lorebookPath = path.join(tavernDir, lorebookFile)
    const stylePresetPath = path.join(tavernDir, stylePresetFile)

    fs.writeFileSync(hostCardPath, `${JSON.stringify(hostCard, null, 2)}\n`, "utf-8")
    fs.writeFileSync(lorebookPath, `${JSON.stringify(lorebook, null, 2)}\n`, "utf-8")
    fs.writeFileSync(stylePresetPath, `${JSON.stringify(stylePreset, null, 2)}\n`, "utf-8")
    writtenFiles.push(hostCardPath, lorebookPath, stylePresetPath)

    const manifest: TavernExportManifest = {
      version: "1.0",
      bookTitle: bundle.bookTitle,
      genre: bundle.genre,
      exportedAt: new Date().toISOString(),
      hostCardFile,
      characterCardFiles,
      lorebookFile,
      stylePresetFile,
      archetypesSummary,
    }
    const manifestPath = path.join(tavernDir, "manifest.json")
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf-8")
    writtenFiles.push(manifestPath)

    return {
      tavernDir,
      manifestPath,
      manifest,
      hostCard,
      characterCards,
      lorebook,
      stylePreset,
      writtenFiles,
    }
  }

  /**
   * Resolves what assets `story-long-write` mounts from `拆文库/{书名}/tavern/`:
   * - `"original"` (default): mounts ONLY anonymized `extensions.opentrope.archetype`
   *   prototypes + anonymized style rhythm directives so original proper nouns never leak.
   * - `"fanfic"` / `"sequel"`: mounts the playable original named CCv3 cards + Lorebook + Preset.
   */
  resolveAnalyzeMount(
    tavernDir: string,
    projectType: MountProjectType = "original",
  ): ResolvedAnalyzeMount {
    const manifestPath = path.join(tavernDir, "manifest.json")
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Analyze tavern manifest not found at ${manifestPath}`)
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as TavernExportManifest

    const readJson = <T>(fileName: string): T =>
      JSON.parse(fs.readFileSync(path.join(tavernDir, fileName), "utf-8")) as T

    const allCards = manifest.characterCardFiles.map((f) => readJson<CharacterCardV3Document>(f))
    const stylePreset = readJson<TavernPresetDocument>(manifest.stylePresetFile)
    const anonymizedDirectives = Array.isArray(
      stylePreset.extensions?.opentrope_anonymized_directives,
    )
      ? (stylePreset.extensions.opentrope_anonymized_directives as string[])
      : []

    const archetypes = allCards
      .map((c) => c.data.extensions?.opentrope?.archetype)
      .filter((a): a is OpenTropeArchetypeExtension => Boolean(a && a.anonymized))

    if (projectType === "original") {
      return {
        projectType,
        mountedOriginalCards: [],
        mountedOriginalLorebook: null,
        mountedArchetypes: archetypes,
        mountedStylePreset: stylePreset,
        anonymizedStyleDirectives: anonymizedDirectives,
      }
    }

    const hostCard = readJson<CharacterCardV3Document>(manifest.hostCardFile)
    const lorebook = readJson<LorebookDocument>(manifest.lorebookFile)

    return {
      projectType,
      mountedOriginalCards: [hostCard, ...allCards],
      mountedOriginalLorebook: lorebook,
      mountedArchetypes: archetypes,
      mountedStylePreset: stylePreset,
      anonymizedStyleDirectives: anonymizedDirectives,
    }
  }
}
