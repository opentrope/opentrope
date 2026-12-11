/**
 * OpenTrope Tavern Compatibility Engine — Order-Preserving Card Importer,
 * Workspace Projector & Multi-Card Lorebook Deduplicator
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Implements OpenTrope's "Order-Preserving Truth + Categorized Markdown Views +
 * Multi-Card Fingerprint Deduplication" import architecture.
 */

import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type {
  CharacterBook,
  CharacterBookEntry,
  CharacterCardV3,
  DeduplicatedLorebooksResult,
  LorebookEntryCategory,
  ProjectWorkspaceOptions,
  ProjectedFileEntry,
  ProjectedWorkspacePlan,
} from "../types.ts"
import { inspectTavernHelper } from "../sandbox/tavern-helper-interceptor.ts"
import {
  classifyCard,
  classifyLorebookEntry,
  detectAlternateGreetings,
  detectSwitchGroups,
  hasEjsSyntax,
  isInitVarEntry,
  isXmlWrapperEntry,
} from "./classifier.ts"

/**
 * Compute deterministic SHA-256 fingerprint for a Lorebook entry based on
 * `(normalized comment + sorted normalized keys + normalized content)`.
 */
export function computeEntryFingerprint(entry: CharacterBookEntry): string {
  const normComment = (entry.comment ?? entry.name ?? "").trim().toLowerCase()
  const normKeys = [...(entry.keys ?? [])]
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join("|")
  const normContent = (entry.content ?? "").replace(/\r\n/g, "\n").trim()

  return createHash("sha256")
    .update(`${normComment}\u0000${normKeys}\u0000${normContent}`)
    .digest("hex")
}

/**
 * Deduplicate Lorebook entries across multiple imported Character Cards sharing
 * the same world setting:
 * - Entries whose `(comment + keys + content hash)` fingerprint appears in >= 2
 *   cards are promoted into a single shared `commonLorebook` (preserving first-seen
 *   `insertion_order`, `position`, `depth`, and extensions).
 * - Entries unique to a single card remain in that card's local lorebook.
 */
export function deduplicateMultiCardLorebooks(
  cards: CharacterCardV3[],
): DeduplicatedLorebooksResult {
  const fingerprintCounts = new Map<string, number>()
  const fingerprintFirstEntry = new Map<string, CharacterBookEntry>()
  const cardFingerprints: Array<{
    cardKey: string
    entries: Array<{ fp: string; entry: CharacterBookEntry }>
  }> = []

  let totalInputEntries = 0

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]
    const cardKey = card.data.name?.trim() || `card_${i + 1}`
    const entries = card.data.character_book?.entries ?? []
    const seenInCard = new Set<string>()
    const mapped: Array<{ fp: string; entry: CharacterBookEntry }> = []

    for (const entry of entries) {
      totalInputEntries += 1
      const fp = computeEntryFingerprint(entry)
      mapped.push({ fp, entry })
      if (!seenInCard.has(fp)) {
        seenInCard.add(fp)
        fingerprintCounts.set(fp, (fingerprintCounts.get(fp) ?? 0) + 1)
        if (!fingerprintFirstEntry.has(fp)) {
          fingerprintFirstEntry.set(fp, structuredClone(entry))
        }
      }
    }

    cardFingerprints.push({ cardKey, entries: mapped })
  }

  const duplicateFingerprints: string[] = []
  const commonEntries: CharacterBookEntry[] = []

  for (const [fp, count] of fingerprintCounts.entries()) {
    if (count >= 2) {
      duplicateFingerprints.push(fp)
      const entry = fingerprintFirstEntry.get(fp)
      if (entry) {
        commonEntries.push(entry)
      }
    }
  }

  const commonSet = new Set(duplicateFingerprints)
  const localLorebooks = new Map<string, CharacterBook>()
  let localEntriesCount = 0

  for (const item of cardFingerprints) {
    const seenLocal = new Set<string>()
    const uniqueEntries: CharacterBookEntry[] = []
    for (const { fp, entry } of item.entries) {
      if (commonSet.has(fp)) continue
      if (seenLocal.has(fp)) continue
      seenLocal.add(fp)
      uniqueEntries.push(structuredClone(entry))
    }
    localEntriesCount += uniqueEntries.length
    localLorebooks.set(item.cardKey, {
      name: `${item.cardKey} (Local)`,
      entries: uniqueEntries,
    })
  }

  const deduplicatedCount =
    totalInputEntries - (commonEntries.length + localEntriesCount)

  return {
    commonLorebook: {
      name: "Shared World Lorebook",
      entries: commonEntries,
    },
    localLorebooks,
    duplicateFingerprints,
    stats: {
      totalInputEntries,
      commonEntries: commonEntries.length,
      localEntries: localEntriesCount,
      deduplicatedCount,
    },
  }
}

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60)
  return cleaned || fallback
}

function buildProtagonistCard(
  protagonistName: string,
  description: string,
): CharacterCardV3 {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: protagonistName,
      description,
      personality: "",
      scenario: "",
      first_mes: "",
      mes_example: "",
      creator_notes:
        "Auto-generated {{user}} protagonist persona card mapped by OpenTrope.",
      system_prompt: "",
      post_history_instructions: "",
      alternate_greetings: [],
      tags: ["protagonist", "user-persona"],
      creator: "OpenTrope",
      character_version: "1.0",
      extensions: {
        opentrope: {
          pacingRole: "protagonist",
          sourceCardKind: "single_character",
        },
      },
    },
  }
}

function formatEntryMarkdownSection(entry: CharacterBookEntry): string {
  const title = entry.comment?.trim() || entry.name?.trim() || `Entry #${entry.id ?? "?"}`
  const keys = (entry.keys ?? []).filter(Boolean)
  const meta: string[] = [
    `order=${entry.insertion_order}`,
    `enabled=${entry.enabled !== false}`,
    `constant=${Boolean(entry.constant)}`,
  ]
  if (entry.extensions?.position !== undefined) {
    meta.push(`pos=${entry.extensions.position}`)
  } else if (entry.position) {
    meta.push(`pos=${entry.position}`)
  }
  if (entry.extensions?.depth !== undefined && entry.extensions?.position === 4) {
    meta.push(`depth=${entry.extensions.depth}`)
  }
  if (hasEjsSyntax(entry.content)) {
    meta.push("dynamic_ejs=true")
  }

  const lines: string[] = [`## ${title}`, "", `> 元数据: \`${meta.join(" | ")}\``]
  if (keys.length > 0) {
    lines.push(`> 触发词: ${keys.map((k) => `\`${k}\``).join(", ")}`)
  }
  lines.push("", entry.content.trim(), "")
  return lines.join("\n")
}

function renderCategoryMarkdown(
  heading: string,
  entries: CharacterBookEntry[],
): string {
  // Display sorted by ascending insertion_order so human readers see exact prompt order
  const sorted = [...entries].sort(
    (a, b) => a.insertion_order - b.insertion_order,
  )
  const header = [
    `# ${heading}`,
    "",
    `> 自动派生只读视图（共 ${sorted.length} 条）。真源位于对应 \`.lorebook.json\`，请勿手动破坏底层条目顺序。`,
    "",
  ]
  return [...header, ...sorted.map(formatEntryMarkdownSection)].join("\n")
}

function renderCardProfileMarkdown(card: CharacterCardV3): string {
  const d = card.data
  const sections: string[] = [`# ${d.name || "未命名角色"}`, ""]
  if (d.description.trim()) {
    sections.push("## 核心描述", "", d.description.trim(), "")
  }
  if (d.personality.trim()) {
    sections.push("## 性格特征", "", d.personality.trim(), "")
  }
  if (d.scenario.trim()) {
    sections.push("## 初始场景", "", d.scenario.trim(), "")
  }
  if (d.creator_notes.trim()) {
    sections.push("## 作者备注", "", d.creator_notes.trim(), "")
  }
  return sections.join("\n")
}

/**
 * Project a CCv3 Character Card (Single Character OR World/Ensemble Host Card)
 * into an OpenTrope project workspace plan:
 * - Preserves 100% of `character_book` as exact-order `.lorebook.json`
 *   (including negative `insertion_order`, `position`, `depth`, XML wrappers, EJS).
 * - Preserves full card JSON (with `extensions.opentrope`, `regex_scripts`, `tavern_helper`).
 * - Generates human/agent-readable Markdown views under `设定/角色/`, `设定/势力/`,
 *   `设定/世界观/`, `设定/文风/`.
 * - Maps `{{user}}` to `设定/主角.card.json`.
 * - Detects `alternate_greetings`, toggleable switch groups, `[initvar]`, and
 *   runs static security inspection on `extensions.tavern_helper`.
 */
export function projectCardToWorkspace(
  card: CharacterCardV3,
  opts: ProjectWorkspaceOptions = {},
): ProjectedWorkspacePlan {
  const classification = classifyCard(card)
  const alternateGreetings = detectAlternateGreetings(card)
  const entries = card.data.character_book?.entries ?? []
  const switchGroups = detectSwitchGroups(entries)
  const tavernHelperAudit = inspectTavernHelper(card.data.extensions?.tavern_helper)
  const initVarEntry = entries.find((e) => isInitVarEntry(e))

  const cardStem = sanitizeFilename(
    opts.bookStem ?? card.data.name,
    classification.kind === "world_ensemble_host" ? "主世界" : "角色",
  )

  // Clone card and attach sourceCardKind metadata inside extensions.opentrope without mutating input
  const enrichedCard: CharacterCardV3 = structuredClone(card)
  enrichedCard.data.extensions = {
    ...enrichedCard.data.extensions,
    opentrope: {
      ...enrichedCard.data.extensions?.opentrope,
      sourceCardKind: classification.kind,
    },
  }

  const cardRelPath =
    classification.kind === "world_ensemble_host"
      ? `设定/世界观/${cardStem}.card.json`
      : `设定/角色/${cardStem}.card.json`

  const cardFile: ProjectedFileEntry = {
    relativePath: cardRelPath,
    content: JSON.stringify(enrichedCard, null, 2),
    kind: "source_truth",
  }

  // 100% order-preserving lorebook.json truth file
  let lorebookFile: ProjectedFileEntry | undefined
  if (card.data.character_book) {
    const loreStem = sanitizeFilename(
      opts.bookStem ?? card.data.character_book.name ?? card.data.name,
      "核心世界观",
    )
    lorebookFile = {
      relativePath: `设定/世界观/${loreStem}.lorebook.json`,
      content: JSON.stringify(card.data.character_book, null, 2),
      kind: "source_truth",
    }
  }

  // Map `{{user}}` to first-class protagonist card `设定/主角.card.json`
  const protagonistCard = buildProtagonistCard(
    opts.protagonistName ?? "主角",
    opts.protagonistDescription ?? "",
  )
  const personaCardFile: ProjectedFileEntry = {
    relativePath: "设定/主角.card.json",
    content: JSON.stringify(protagonistCard, null, 2),
    kind: "persona_card",
  }

  // Build categorized readable Markdown projections
  const markdownViews: ProjectedFileEntry[] = []

  // For single character cards, also emit the main profile markdown in `设定/角色/`
  if (classification.kind === "single_character") {
    markdownViews.push({
      relativePath: `设定/角色/${cardStem}.md`,
      content: renderCardProfileMarkdown(card),
      kind: "derived_markdown",
    })
  } else if (
    card.data.description.trim() ||
    card.data.scenario.trim() ||
    card.data.creator_notes.trim()
  ) {
    markdownViews.push({
      relativePath: `设定/世界观/${cardStem}_总览.md`,
      content: renderCardProfileMarkdown(card),
      kind: "derived_markdown",
    })
  }

  // Group lorebook entries by semantic category (excluding bare XML wrappers from MD clutter)
  const buckets: Record<LorebookEntryCategory, CharacterBookEntry[]> = {
    character: [],
    faction: [],
    rule: [],
    style: [],
    event: [],
    system: [],
  }

  for (const entry of entries) {
    if (isXmlWrapperEntry(entry)) continue
    const cat = classifyLorebookEntry(entry)
    buckets[cat].push(entry)
  }

  if (buckets.character.length > 0) {
    markdownViews.push({
      relativePath: `设定/角色/${cardStem}_角色表.md`,
      content: renderCategoryMarkdown(`${cardStem} — 角色设定`, buckets.character),
      kind: "derived_markdown",
    })
  }

  if (buckets.faction.length > 0) {
    markdownViews.push({
      relativePath: `设定/势力/${cardStem}_势力表.md`,
      content: renderCategoryMarkdown(`${cardStem} — 势力组织`, buckets.faction),
      kind: "derived_markdown",
    })
  }

  const worldRuleAndEvents = [...buckets.rule, ...buckets.event]
  if (worldRuleAndEvents.length > 0) {
    markdownViews.push({
      relativePath: `设定/世界观/${cardStem}_世界观与事件.md`,
      content: renderCategoryMarkdown(
        `${cardStem} — 世界观规则与事件`,
        worldRuleAndEvents,
      ),
      kind: "derived_markdown",
    })
  }

  if (buckets.style.length > 0) {
    markdownViews.push({
      relativePath: `设定/文风/${cardStem}_文风指南.md`,
      content: renderCategoryMarkdown(`${cardStem} — 文风与叙事规范`, buckets.style),
      kind: "derived_markdown",
    })
  }

  return {
    classification,
    cardFile,
    lorebookFile,
    personaCardFile,
    markdownViews,
    alternateGreetings,
    switchGroups,
    tavernHelperAudit,
    initVarEntry,
  }
}

/**
 * Materialize a `ProjectedWorkspacePlan` onto disk under `rootDir`.
 */
export async function writeProjectedWorkspace(
  rootDir: string,
  plan: ProjectedWorkspacePlan,
): Promise<string[]> {
  const files: ProjectedFileEntry[] = [
    plan.cardFile,
    ...(plan.lorebookFile ? [plan.lorebookFile] : []),
    plan.personaCardFile,
    ...plan.markdownViews,
  ]

  const written: string[] = []
  for (const file of files) {
    const absPath = join(rootDir, file.relativePath)
    await mkdir(dirname(absPath), { recursive: true })
    await writeFile(absPath, file.content, "utf-8")
    written.push(absPath)
  }
  return written
}
