import type {
  CardDocumentDto,
  CardRegexScriptDto,
  LorebookDocumentDto,
  LorebookEntryDto,
} from "@opencode/client/opentrope"
import { Schema } from "effect"

const isFiniteNumber = Schema.is(Schema.Finite)

export type CardKindOption = "single_character" | "world_ensemble_host"

export type LorebookFilterKind = "all" | "constant" | "keyword" | "disabled"

export type LorebookPositionCode =
  | "before_char"
  | "after_char"
  | "an_top"
  | "an_bottom"
  | "at_depth"
  | "em_top"
  | "em_bottom"
  | "outlet"

export const MAX_CARD_AVATAR_BYTES = 5 * 1024 * 1024

export const CARD_REGEX_PLACEMENTS: ReadonlyArray<{ readonly code: number; readonly key: string }> = [
  { code: 1, key: "user" },
  { code: 2, key: "ai" },
  { code: 3, key: "slash" },
  { code: 5, key: "worldinfo" },
]

export const LOREBOOK_POSITION_CODES: readonly LorebookPositionCode[] = [
  "before_char",
  "after_char",
  "an_top",
  "an_bottom",
  "at_depth",
  "em_top",
  "em_bottom",
  "outlet",
]

export const LOREBOOK_SELECTIVE_LOGIC_CODES: readonly number[] = [0, 1, 2, 3]

export const LOREBOOK_ROLE_CODES: readonly number[] = [0, 1, 2]

export interface FilteredLorebookEntry {
  readonly entry: LorebookEntryDto
  readonly index: number
}

export interface AvatarValidationResult {
  readonly ok: boolean
  readonly reason?: "not_png" | "too_large"
}

export function parseCommaList(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .flatMap((part) => {
      const trimmed = part.trim()

      return trimmed.length > 0 ? [trimmed] : []
    })
}

export function formatCommaList(items: readonly string[]): string {
  return items.join(", ")
}

export function reorderListItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta

  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return [...items]
  }

  const next = [...items]
  const current = next[index]
  const neighbor = next[target]

  if (current === undefined || neighbor === undefined) return next

  next[index] = neighbor
  next[target] = current

  return next
}

export function validateAvatarFileMeta(file: {
  readonly name: string
  readonly size: number
  readonly type: string
}): AvatarValidationResult {
  const isPngType = file.type === "image/png" || file.name.toLowerCase().endsWith(".png")

  if (!isPngType) return { ok: false, reason: "not_png" }

  if (file.size <= 0 || file.size > MAX_CARD_AVATAR_BYTES) return { ok: false, reason: "too_large" }

  return { ok: true }
}

export function createEmptyCardDraft(kind: CardKindOption, name = ""): CardDocumentDto {
  const extensions: CardDocumentDto["extensions"] = {
    opentrope: {
      sourceCardKind: kind,
    },
  }

  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    name,
    nickname: "",
    description: "",
    personality: "",
    scenario: "",
    first_mes: "",
    mes_example: "",
    creator_notes: "",
    system_prompt: "",
    post_history_instructions: "",
    alternate_greetings: [],
    tags: kind === "world_ensemble_host" ? ["world", "ensemble"] : [],
    creator: "",
    character_version: "1.0",
    regexScripts: [],
    extensions,
  }
}

export function createEmptyRegexScript(id: string, index: number): CardRegexScriptDto {
  return {
    id,
    scriptName: `Regex ${index + 1}`,
    findRegex: "",
    replaceString: "",
    placement: [2],
    disabled: false,
    markdownOnly: false,
    promptOnly: false,
  }
}

export function toggleRegexPlacement(placement: readonly number[], code: number, enabled: boolean): number[] {
  const withoutCode = placement.filter((item) => item !== code)

  if (!enabled) return withoutCode

  return [...withoutCode, code].sort((a, b) => a - b)
}

export function normalizeCardRegexScript(script: CardRegexScriptDto, fallbackIndex: number): CardRegexScriptDto {
  const dedupedPlacement: number[] = []

  for (const code of script.placement) {
    if (Number.isFinite(code) && !dedupedPlacement.includes(code)) {
      dedupedPlacement.push(code)
    }
  }

  const placement = dedupedPlacement.length > 0 ? dedupedPlacement.sort((a, b) => a - b) : [2]

  return {
    ...script,
    id: script.id.trim() || `regex_${fallbackIndex}`,
    scriptName: script.scriptName.trim() || `Regex ${fallbackIndex + 1}`,
    findRegex: script.findRegex,
    replaceString: script.replaceString,
    placement,
    disabled: Boolean(script.disabled),
    markdownOnly: Boolean(script.markdownOnly),
    promptOnly: Boolean(script.promptOnly),
  }
}

export function listPreservedExtensionKeys(extensions: CardDocumentDto["extensions"] | undefined): string[] {
  if (!extensions) return []

  return Object.keys(extensions)
    .filter((key) => key !== "regex_scripts")
    .sort((a, b) => a.localeCompare(b))
}

export function buildCardSavePayload(input: {
  readonly draft: CardDocumentDto
  readonly rawExtensions: CardDocumentDto["extensions"]
  readonly tagsCsv: string
}): CardDocumentDto {
  const mergedExtensions: CardDocumentDto["extensions"] = {
    ...input.rawExtensions,
    ...input.draft.extensions,
  }

  const normalizedScripts = input.draft.regexScripts.map((script, idx) => normalizeCardRegexScript(script, idx))

  return {
    spec: "chara_card_v3",
    spec_version: input.draft.spec_version || "3.0",
    name: input.draft.name.trim(),
    nickname: input.draft.nickname,
    description: input.draft.description,
    personality: input.draft.personality,
    scenario: input.draft.scenario,
    first_mes: input.draft.first_mes,
    mes_example: input.draft.mes_example,
    creator_notes: input.draft.creator_notes,
    system_prompt: input.draft.system_prompt,
    post_history_instructions: input.draft.post_history_instructions,
    alternate_greetings: [...input.draft.alternate_greetings],
    group_only_greetings: input.draft.group_only_greetings,
    tags: parseCommaList(input.tagsCsv),
    creator: input.draft.creator,
    character_version: input.draft.character_version || "1.0",
    regexScripts: normalizedScripts,
    characterBook: input.draft.characterBook,
    extensions: mergedExtensions,
  }
}

export function positionToNumericCode(position: string | number | undefined): number {
  if (isFiniteNumber(position)) return position

  const normalized = String(position ?? "before_char").toLowerCase()

  if (normalized === "after_char" || normalized === "after") return 1

  if (normalized === "an_top" || normalized === "before_an") return 2

  if (normalized === "an_bottom" || normalized === "after_an") return 3

  if (normalized === "at_depth" || normalized === "depth") return 4

  if (normalized === "em_top") return 5

  if (normalized === "em_bottom") return 6

  if (normalized === "outlet") return 7

  return 0
}

export function normalizeLorebookPositionCode(position: string | number | undefined): LorebookPositionCode {
  const numeric = positionToNumericCode(position)

  return LOREBOOK_POSITION_CODES[numeric] ?? "before_char"
}

export function createEmptyLorebookDraft(name = ""): LorebookDocumentDto {
  return {
    name,
    description: "",
    scan_depth: 4,
    token_budget: 2048,
    recursive_scanning: true,
    entries: [],
    extensions: {},
  }
}

export function nextLorebookEntryId(entries: readonly LorebookEntryDto[]): number {
  const maxId = entries.reduce((highest, entry) => {
    const candidate = isFiniteNumber(entry.id) ? entry.id : isFiniteNumber(entry.uid) ? entry.uid : -1

    return candidate > highest ? candidate : highest
  }, -1)

  return maxId + 1
}

export function createEmptyLorebookEntry(id: number): LorebookEntryDto {
  return {
    id,
    uid: id,
    keys: [],
    secondary_keys: [],
    comment: "",
    content: "",
    constant: false,
    selective: true,
    insertion_order: 100,
    enabled: true,
    position: "before_char",
    depth: 4,
    role: 0,
    selectiveLogic: 0,
    probability: 100,
    useProbability: true,
    case_sensitive: false,
    match_whole_words: false,
    exclude_recursion: false,
    prevent_recursion: false,
    delay_until_recursion: false,
    group: "",
    extensions: {
      position: 0,
    },
  }
}

export function duplicateLorebookEntry(entry: LorebookEntryDto, nextId: number): LorebookEntryDto {
  return {
    ...entry,
    id: nextId,
    uid: nextId,
    keys: [...entry.keys],
    secondary_keys: [...entry.secondary_keys],
    comment: entry.comment ? `${entry.comment} (Copy)` : `Entry ${nextId}`,
    extensions: { ...entry.extensions },
  }
}

export function parseSignedInteger(raw: string, fallback: number): number {
  const trimmed = raw.trim()

  if (!/^-?\d+$/.test(trimmed)) return fallback

  const parsed = Number.parseInt(trimmed, 10)

  return Number.isSafeInteger(parsed) ? parsed : fallback
}

export function parseClampedInteger(raw: string, fallback: number, min: number, max: number): number {
  const parsed = parseSignedInteger(raw, fallback)

  return Math.max(min, Math.min(max, parsed))
}

export function normalizeLorebookEntryForSave(
  entry: LorebookEntryDto,
  overrides: {
    readonly keysCsv: string
    readonly secondaryKeysCsv: string
    readonly insertionOrderRaw: string
    readonly depthRaw: string
    readonly probabilityRaw: string
  },
): LorebookEntryDto {
  const insertionOrder = parseSignedInteger(overrides.insertionOrderRaw, entry.insertion_order)
  const depth = parseClampedInteger(overrides.depthRaw, entry.depth ?? 4, 0, 999)
  const probability = parseClampedInteger(overrides.probabilityRaw, entry.probability ?? 100, 0, 100)
  const positionCode = normalizeLorebookPositionCode(entry.position)
  const numericPosition = positionToNumericCode(positionCode)

  const mergedExtensions: LorebookEntryDto["extensions"] = {
    ...entry.extensions,
    position: numericPosition,
    depth,
    role: entry.role ?? 0,
    selectiveLogic: entry.selectiveLogic ?? 0,
    probability,
    useProbability: entry.useProbability ?? true,
    case_sensitive: entry.case_sensitive ?? false,
    match_whole_words: entry.match_whole_words ?? false,
    exclude_recursion: entry.exclude_recursion ?? false,
    prevent_recursion: entry.prevent_recursion ?? false,
    delay_until_recursion: entry.delay_until_recursion ?? false,
    group: entry.group ?? "",
  }

  return {
    ...entry,
    keys: parseCommaList(overrides.keysCsv),
    secondary_keys: parseCommaList(overrides.secondaryKeysCsv),
    insertion_order: insertionOrder,
    position: positionCode,
    depth,
    role: entry.role ?? 0,
    selectiveLogic: entry.selectiveLogic ?? 0,
    probability,
    useProbability: entry.useProbability ?? true,
    extensions: mergedExtensions,
  }
}

export function filterLorebookEntries(
  entries: readonly LorebookEntryDto[],
  query: string,
  filter: LorebookFilterKind,
): readonly FilteredLorebookEntry[] {
  const needle = query.trim().toLowerCase()

  return entries.flatMap((entry, index) => {
    if (filter === "constant" && !entry.constant) return []

    if (filter === "keyword" && entry.constant) return []

    if (filter === "disabled" && entry.enabled) return []

    if (needle.length > 0) {
      const haystack = [
        entry.comment,
        entry.keys.join(" "),
        entry.secondary_keys.join(" "),
        entry.content,
        entry.group ?? "",
      ]
        .join("\n")
        .toLowerCase()

      if (!haystack.includes(needle)) return []
    }

    return [{ entry, index }]
  })
}

export function buildLorebookSavePayload(input: {
  readonly draft: LorebookDocumentDto
  readonly rawExtensions: LorebookDocumentDto["extensions"]
}): LorebookDocumentDto {
  return {
    name: input.draft.name.trim() || "worldbook",
    description: input.draft.description,
    scan_depth: input.draft.scan_depth,
    token_budget: input.draft.token_budget,
    recursive_scanning: input.draft.recursive_scanning,
    entries: input.draft.entries.map((entry) => ({
      ...entry,
      keys: [...entry.keys],
      secondary_keys: [...entry.secondary_keys],
      extensions: {
        ...entry.extensions,
        position: positionToNumericCode(entry.position),
      },
    })),
    extensions: {
      ...input.rawExtensions,
      ...input.draft.extensions,
    },
  }
}
