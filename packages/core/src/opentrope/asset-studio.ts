export * as OpenTropeAssetStudio from "./asset-studio.js"

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { sanitizeFileSegment } from "@opentrope/story-core"
import { MAIN_BRANCH_ID, StoryStateStore } from "@opentrope/story-state"
import {
  RegexPlacement,
  applyRegexScript,
  compileRegexString,
  decodeCardFromJson,
  normalizeToV3,
  renderEjsTemplate,
  type CharacterBook,
  type CharacterBookEntry,
  type CharacterCardV3,
  type RegexScript,
} from "@opentrope/tavern-compat"
import type {
  CardDocumentDto,
  CardRegexScriptDto,
  DeleteCardAssetRequest,
  DeleteCardAssetResponse,
  DeleteLorebookAssetRequest,
  DeleteLorebookAssetResponse,
  GetCardAssetResponse,
  GetLorebookAssetResponse,
  LorebookDocumentDto,
  LorebookEntryDto,
  SaveCardAssetRequest,
  SaveCardAssetResponse,
  SaveLorebookAssetRequest,
  SaveLorebookAssetResponse,
  ValidateAssetRequest,
  ValidateAssetResponse,
  ValidateEjsAssetRequest,
  ValidateRegexAssetRequest,
  WorkspaceAssetSummaryDto,
  WorkspaceAssetsResponse,
} from "./contract.js"
import { openTropeEventHub } from "./service.js"

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const MAX_AVATAR_BYTES = 5 * 1024 * 1024
const SLASH_REGEX_RE = /^\/([\s\S]+)\/([dgimsuvy]*)$/

const KNOWN_TOP_CARD_KEYS = new Set(["spec", "spec_version", "data"])
const KNOWN_CARD_DATA_KEYS = new Set([
  "name",
  "nickname",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "creator_notes",
  "system_prompt",
  "post_history_instructions",
  "alternate_greetings",
  "group_only_greetings",
  "tags",
  "creator",
  "character_version",
  "extensions",
  "character_book",
])
const KNOWN_LOREBOOK_KEYS = new Set([
  "name",
  "description",
  "scan_depth",
  "token_budget",
  "recursive_scanning",
  "entries",
  "extensions",
])
const LOREBOOK_ENTRY_EXTENSION_ONLY_KEYS = new Set([
  "depth",
  "role",
  "selectiveLogic",
  "probability",
  "useProbability",
  "match_whole_words",
  "exclude_recursion",
  "prevent_recursion",
  "delay_until_recursion",
  "group",
])

interface ConfinedAssetPath {
  readonly dir: string
  readonly realRoot: string
  readonly absolutePath: string
  readonly relativePath: string
}

function resolveWorkspaceDir(dir?: string): string {
  return path.resolve(dir && dir.trim().length > 0 ? dir : process.cwd())
}

function realpathOrResolved(targetPath: string): string {
  if (!fs.existsSync(targetPath)) return path.resolve(targetPath)
  return fs.realpathSync.native(targetPath)
}

function isWithinRoot(realRoot: string, candidateRealPath: string, allowEqual: boolean): boolean {
  if (allowEqual && candidateRealPath === realRoot) return true
  const prefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`
  return candidateRealPath.startsWith(prefix)
}

function assertNoEscapingSymlink(realRoot: string, segments: readonly string[]): void {
  let cursor = realRoot
  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]!)
    let stat: fs.Stats
    try {
      stat = fs.lstatSync(cursor)
    } catch {
      return
    }
    if (stat.isSymbolicLink()) {
      const resolvedLink = path.resolve(path.dirname(cursor), fs.readlinkSync(cursor))
      const canonical = fs.existsSync(resolvedLink) ? fs.realpathSync.native(resolvedLink) : resolvedLink
      if (!isWithinRoot(realRoot, canonical, false)) {
        throw new Error(`Invalid path: symlink "${segments.slice(0, i + 1).join("/")}" escapes workspace`)
      }
    }
    if (fs.existsSync(cursor)) {
      const canonical = fs.realpathSync.native(cursor)
      if (!isWithinRoot(realRoot, canonical, false)) {
        throw new Error(`Invalid path: "${segments.slice(0, i + 1).join("/")}" escapes workspace`)
      }
    }
  }
}

function normalizeAssetSegments(rawPath: string): string[] {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new Error("Invalid path: path must not be empty")
  }
  if (rawPath.includes("\0")) {
    throw new Error("Invalid path: null byte is not allowed")
  }
  const slashNormalized = rawPath.trim().replace(/\\/g, "/")
  if (slashNormalized.startsWith("/") || /^[A-Za-z]:/.test(slashNormalized)) {
    throw new Error(`Invalid path: absolute path "${rawPath}" is not allowed`)
  }
  const stripped = slashNormalized.startsWith("./") ? slashNormalized.slice(2) : slashNormalized
  const segments = stripped.split("/")
  if (segments.length < 2 || segments.some((seg) => !seg || seg === "." || seg === ".." || seg.startsWith("."))) {
    throw new Error(`Invalid path: "${rawPath}" contains disallowed path segments`)
  }
  if (segments[0] !== "设定") {
    throw new Error(`Invalid path: "${rawPath}" must reside inside 设定/`)
  }
  return segments
}

export function resolveConfinedCardPath(rootDir: string, rawPath: string): ConfinedAssetPath {
  const dir = resolveWorkspaceDir(rootDir)
  const realRoot = realpathOrResolved(dir)
  const segments = normalizeAssetSegments(rawPath)
  const last = segments[segments.length - 1]!
  if (!last.toLowerCase().endsWith(".card.json")) {
    throw new Error(`Invalid card path: "${rawPath}" must end with .card.json`)
  }
  const absolutePath = path.resolve(realRoot, ...segments)
  if (!isWithinRoot(realRoot, absolutePath, false)) {
    throw new Error(`Invalid card path: "${rawPath}" escapes workspace`)
  }
  assertNoEscapingSymlink(realRoot, segments)
  return { dir, realRoot, absolutePath, relativePath: segments.join("/") }
}

export function resolveConfinedLorebookPath(rootDir: string, rawPath: string): ConfinedAssetPath {
  const dir = resolveWorkspaceDir(rootDir)
  const realRoot = realpathOrResolved(dir)
  const segments = normalizeAssetSegments(rawPath)
  const last = segments[segments.length - 1]!
  if (!last.toLowerCase().endsWith(".lorebook.json")) {
    throw new Error(`Invalid lorebook path: "${rawPath}" must end with .lorebook.json`)
  }
  const absolutePath = path.resolve(realRoot, ...segments)
  if (!isWithinRoot(realRoot, absolutePath, false)) {
    throw new Error(`Invalid lorebook path: "${rawPath}" escapes workspace`)
  }
  assertNoEscapingSymlink(realRoot, segments)
  return { dir, realRoot, absolutePath, relativePath: segments.join("/") }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function isPngBuffer(buf: Uint8Array): boolean {
  if (buf.byteLength < PNG_MAGIC.length) return false
  for (let i = 0; i < PNG_MAGIC.length; i += 1) {
    if (buf[i] !== PNG_MAGIC[i]) return false
  }
  return true
}

export function resolveSiblingAvatarPng(cardFilePath: string): string | undefined {
  const avatarPath = cardFilePath.replace(/\.card\.json$/i, ".png")
  if (avatarPath === cardFilePath || !fs.existsSync(avatarPath)) return undefined
  const stat = fs.statSync(avatarPath)
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_AVATAR_BYTES) return undefined
  const head = Buffer.alloc(8)
  const fd = fs.openSync(avatarPath, "r")
  try {
    const readBytes = fs.readSync(fd, head, 0, 8, 0)
    if (readBytes < 8 || !isPngBuffer(head)) return undefined
  } finally {
    fs.closeSync(fd)
  }
  return avatarPath
}

function writeFileAtomically(targetPath: string, data: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`
  const tmpPath = `${targetPath}.tmp-${token}`
  if (typeof data === "string") {
    fs.writeFileSync(tmpPath, data, "utf-8")
  } else {
    fs.writeFileSync(tmpPath, data)
  }
  fs.renameSync(tmpPath, targetPath)
}

function safeReadJsonRecord(filePath: string): Record<string, unknown> | undefined {
  if (!fs.existsSync(filePath)) return undefined
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf-8"))
    return asRecord(parsed)
  } catch {
    return undefined
  }
}

function assertFiniteNumber(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Invalid numeric field "${fieldName}": expected finite number`)
  }
  return value
}

function optionalFiniteNumber(value: unknown, fieldName: string): number | undefined {
  if (value === undefined || value === null) return undefined
  return assertFiniteNumber(value, fieldName)
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item))
}

// ---------------------------------------------------------------------------
// Lorebook Normalization & Lossless Merge
// ---------------------------------------------------------------------------

function normalizeLorebookEntryToDto(raw: CharacterBookEntry, index: number): LorebookEntryDto {
  const ext = asRecord(raw.extensions) ? structuredClone(raw.extensions as Record<string, unknown>) : {}
  const insertionOrder =
    typeof raw.insertion_order === "number" && Number.isFinite(raw.insertion_order) ? raw.insertion_order : index
  const position =
    ext.position !== undefined
      ? (ext.position as string | number)
      : raw.position !== undefined
        ? raw.position
        : "before_char"

  const depth = typeof ext.depth === "number" ? ext.depth : undefined
  const role = typeof ext.role === "number" ? ext.role : undefined
  const selectiveLogic = typeof ext.selectiveLogic === "number" ? ext.selectiveLogic : undefined
  const probability = typeof ext.probability === "number" ? ext.probability : undefined
  const useProbability = typeof ext.useProbability === "boolean" ? ext.useProbability : undefined
  const caseSensitive =
    typeof ext.case_sensitive === "boolean" || ext.case_sensitive === null
      ? (ext.case_sensitive as boolean | null)
      : typeof raw.case_sensitive === "boolean"
        ? raw.case_sensitive
        : undefined
  const matchWholeWords =
    typeof ext.match_whole_words === "boolean" || ext.match_whole_words === null
      ? (ext.match_whole_words as boolean | null)
      : undefined
  const excludeRecursion = typeof ext.exclude_recursion === "boolean" ? ext.exclude_recursion : undefined
  const preventRecursion = typeof ext.prevent_recursion === "boolean" ? ext.prevent_recursion : undefined
  const delayUntilRecursion =
    typeof ext.delay_until_recursion === "boolean" || typeof ext.delay_until_recursion === "number"
      ? (ext.delay_until_recursion as boolean | number)
      : undefined
  const group = typeof ext.group === "string" ? ext.group : undefined

  return {
    ...(raw.id !== undefined ? { id: raw.id } : { id: raw.uid ?? index }),
    ...(raw.uid !== undefined ? { uid: raw.uid } : {}),
    keys: toStringArray(raw.keys),
    secondary_keys: toStringArray(raw.secondary_keys),
    comment: typeof raw.comment === "string" ? raw.comment : typeof raw.name === "string" ? raw.name : "",
    content: typeof raw.content === "string" ? raw.content : "",
    constant: Boolean(raw.constant),
    selective: raw.selective !== undefined ? Boolean(raw.selective) : true,
    insertion_order: insertionOrder,
    enabled: raw.enabled !== false,
    position,
    ...(depth !== undefined ? { depth } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(selectiveLogic !== undefined ? { selectiveLogic } : {}),
    ...(probability !== undefined ? { probability } : {}),
    ...(useProbability !== undefined ? { useProbability } : {}),
    ...(caseSensitive !== undefined ? { case_sensitive: caseSensitive } : {}),
    ...(matchWholeWords !== undefined ? { match_whole_words: matchWholeWords } : {}),
    ...(excludeRecursion !== undefined ? { exclude_recursion: excludeRecursion } : {}),
    ...(preventRecursion !== undefined ? { prevent_recursion: preventRecursion } : {}),
    ...(delayUntilRecursion !== undefined ? { delay_until_recursion: delayUntilRecursion } : {}),
    ...(group !== undefined ? { group } : {}),
    ...(typeof raw.use_regex === "boolean" ? { use_regex: raw.use_regex } : {}),
    ...(typeof raw.priority === "number" ? { priority: raw.priority } : {}),
    extensions: ext,
  }
}

function extractRawBookEntries(rawBook: Record<string, unknown>): CharacterBookEntry[] {
  const rawEntries = rawBook.entries
  if (Array.isArray(rawEntries)) {
    return rawEntries
      .filter((item): item is Record<string, unknown> => Boolean(asRecord(item)))
      .map((item, idx) => normalizeSingleRawBookEntry(item, idx))
  }
  const objEntries = asRecord(rawEntries)
  if (!objEntries) return []
  return Object.entries(objEntries)
    .filter(([, item]) => Boolean(asRecord(item)))
    .map(([key, item], idx) => {
      const rec = item as Record<string, unknown>
      const fallbackId = Number.isNaN(Number(key)) ? idx : Number(key)
      return normalizeSingleRawBookEntry(
        rec.id === undefined && rec.uid === undefined ? { id: fallbackId, ...rec } : rec,
        idx,
      )
    })
}

function normalizeSingleRawBookEntry(raw: Record<string, unknown>, fallbackIndex: number): CharacterBookEntry {
  const keys = Array.isArray(raw.keys)
    ? raw.keys.map((k) => String(k))
    : Array.isArray(raw.key)
      ? raw.key.map((k) => String(k))
      : []
  const secondaryKeys = Array.isArray(raw.secondary_keys)
    ? raw.secondary_keys.map((k) => String(k))
    : Array.isArray(raw.keysecondary)
      ? raw.keysecondary.map((k) => String(k))
      : []
  const insertionOrder =
    typeof raw.insertion_order === "number"
      ? raw.insertion_order
      : typeof raw.order === "number"
        ? raw.order
        : fallbackIndex
  const enabled =
    typeof raw.enabled === "boolean"
      ? raw.enabled
      : typeof raw.disable === "boolean"
        ? !raw.disable
        : true
  const extensions = asRecord(raw.extensions) ? structuredClone(raw.extensions as Record<string, unknown>) : {}

  return {
    ...structuredClone(raw),
    id:
      raw.id !== undefined
        ? (raw.id as number | string)
        : raw.uid !== undefined
          ? (raw.uid as number | string)
          : fallbackIndex,
    keys,
    secondary_keys: secondaryKeys,
    comment: typeof raw.comment === "string" ? raw.comment : typeof raw.name === "string" ? raw.name : "",
    content: typeof raw.content === "string" ? raw.content : "",
    constant: Boolean(raw.constant),
    selective: raw.selective !== undefined ? Boolean(raw.selective) : true,
    insertion_order: insertionOrder,
    enabled,
    position: raw.position !== undefined ? (raw.position as CharacterBookEntry["position"]) : "before_char",
    extensions,
  }
}

export function loadLorebookFileEntries(filePath: string): CharacterBookEntry[] {
  const raw = safeReadJsonRecord(filePath)
  if (!raw) return []
  return extractRawBookEntries(raw)
}

function normalizeLorebookToDto(raw: Record<string, unknown>, fallbackName: string): LorebookDocumentDto {
  const entries = extractRawBookEntries(raw).map((entry, idx) => normalizeLorebookEntryToDto(entry, idx))
  const ext = asRecord(raw.extensions) ? structuredClone(raw.extensions as Record<string, unknown>) : {}
  return {
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name : fallbackName,
    ...(typeof raw.description === "string" ? { description: raw.description } : {}),
    ...(typeof raw.scan_depth === "number" ? { scan_depth: raw.scan_depth } : {}),
    ...(typeof raw.token_budget === "number" ? { token_budget: raw.token_budget } : {}),
    ...(typeof raw.recursive_scanning === "boolean" ? { recursive_scanning: raw.recursive_scanning } : {}),
    entries,
    extensions: ext,
  }
}

function entryKeyForMerge(entry: Record<string, unknown>): string | undefined {
  if (entry.id !== undefined && entry.id !== null) return `id:${String(entry.id)}`
  if (entry.uid !== undefined && entry.uid !== null) return `uid:${String(entry.uid)}`
  return undefined
}

function mergeLorebookEntryLossless(
  incomingRaw: Record<string, unknown>,
  existingEntry: CharacterBookEntry | undefined,
  index: number,
): CharacterBookEntry {
  const existingRecord = existingEntry ? (structuredClone(existingEntry) as Record<string, unknown>) : {}
  const existingExt = asRecord(existingRecord.extensions)
    ? structuredClone(existingRecord.extensions as Record<string, unknown>)
    : {}
  const incomingExt = asRecord(incomingRaw.extensions)
    ? structuredClone(incomingRaw.extensions as Record<string, unknown>)
    : {}

  const mergedExt: Record<string, unknown> = {
    ...existingExt,
    ...incomingExt,
  }

  // Validate numeric fields — explicitly permitting negative `insertion_order`!
  const rawOrder =
    incomingRaw.insertion_order !== undefined
      ? assertFiniteNumber(incomingRaw.insertion_order, `entries[${index}].insertion_order`)
      : typeof existingRecord.insertion_order === "number"
        ? existingRecord.insertion_order
        : index

  const depth = optionalFiniteNumber(incomingRaw.depth, `entries[${index}].depth`)
  const role = optionalFiniteNumber(incomingRaw.role, `entries[${index}].role`)
  const selectiveLogic = optionalFiniteNumber(incomingRaw.selectiveLogic, `entries[${index}].selectiveLogic`)
  const probability = optionalFiniteNumber(incomingRaw.probability, `entries[${index}].probability`)
  const priority = optionalFiniteNumber(incomingRaw.priority, `entries[${index}].priority`)

  if (typeof incomingRaw.position === "number") {
    mergedExt.position = assertFiniteNumber(incomingRaw.position, `entries[${index}].position`)
  } else if (typeof incomingRaw.position === "string") {
    if (incomingRaw.position === "before_char") mergedExt.position = 0
    else if (incomingRaw.position === "after_char") mergedExt.position = 1
  }
  if (depth !== undefined) mergedExt.depth = depth
  if (role !== undefined) mergedExt.role = role
  if (selectiveLogic !== undefined) mergedExt.selectiveLogic = selectiveLogic
  if (probability !== undefined) mergedExt.probability = probability
  if (typeof incomingRaw.useProbability === "boolean") mergedExt.useProbability = incomingRaw.useProbability
  if (typeof incomingRaw.case_sensitive === "boolean" || incomingRaw.case_sensitive === null) {
    mergedExt.case_sensitive = incomingRaw.case_sensitive
  }
  if (typeof incomingRaw.match_whole_words === "boolean" || incomingRaw.match_whole_words === null) {
    mergedExt.match_whole_words = incomingRaw.match_whole_words
  }
  if (typeof incomingRaw.exclude_recursion === "boolean") mergedExt.exclude_recursion = incomingRaw.exclude_recursion
  if (typeof incomingRaw.prevent_recursion === "boolean") mergedExt.prevent_recursion = incomingRaw.prevent_recursion
  if (typeof incomingRaw.delay_until_recursion === "boolean" || typeof incomingRaw.delay_until_recursion === "number") {
    if (typeof incomingRaw.delay_until_recursion === "number") {
      assertFiniteNumber(incomingRaw.delay_until_recursion, `entries[${index}].delay_until_recursion`)
    }
    mergedExt.delay_until_recursion = incomingRaw.delay_until_recursion
  }
  if (typeof incomingRaw.group === "string") mergedExt.group = incomingRaw.group

  const idValue =
    incomingRaw.id !== undefined
      ? (incomingRaw.id as number | string)
      : incomingRaw.uid !== undefined
        ? (incomingRaw.uid as number | string)
        : existingRecord.id !== undefined
          ? (existingRecord.id as number | string)
          : index

  const keys = Array.isArray(incomingRaw.keys)
    ? incomingRaw.keys.map((k) => String(k))
    : Array.isArray(existingRecord.keys)
      ? existingRecord.keys.map((k) => String(k))
      : []

  const secondaryKeys = Array.isArray(incomingRaw.secondary_keys)
    ? incomingRaw.secondary_keys.map((k) => String(k))
    : Array.isArray(existingRecord.secondary_keys)
      ? existingRecord.secondary_keys.map((k) => String(k))
      : []

  const comment =
    typeof incomingRaw.comment === "string"
      ? incomingRaw.comment
      : typeof existingRecord.comment === "string"
        ? existingRecord.comment
        : ""
  const content =
    typeof incomingRaw.content === "string"
      ? incomingRaw.content
      : typeof existingRecord.content === "string"
        ? existingRecord.content
        : ""

  const incomingTopLevel: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(incomingRaw)) {
    if (LOREBOOK_ENTRY_EXTENSION_ONLY_KEYS.has(k) && !Object.hasOwn(existingRecord, k)) continue
    incomingTopLevel[k] = structuredClone(v)
  }

  const merged: CharacterBookEntry = {
    ...existingRecord,
    ...incomingTopLevel,
    id: idValue,
    ...(incomingRaw.uid !== undefined ? { uid: incomingRaw.uid as number | string } : {}),
    keys,
    secondary_keys: secondaryKeys,
    comment,
    content,
    constant: incomingRaw.constant !== undefined ? Boolean(incomingRaw.constant) : Boolean(existingRecord.constant),
    selective:
      incomingRaw.selective !== undefined
        ? Boolean(incomingRaw.selective)
        : existingRecord.selective !== undefined
          ? Boolean(existingRecord.selective)
          : true,
    insertion_order: rawOrder,
    enabled:
      incomingRaw.enabled !== undefined
        ? Boolean(incomingRaw.enabled)
        : existingRecord.enabled !== undefined
          ? Boolean(existingRecord.enabled)
          : true,
    position:
      incomingRaw.position !== undefined
        ? (incomingRaw.position as CharacterBookEntry["position"])
        : existingRecord.position !== undefined
          ? (existingRecord.position as CharacterBookEntry["position"])
          : "before_char",
    ...(priority !== undefined ? { priority } : {}),
    ...(typeof incomingRaw.use_regex === "boolean" ? { use_regex: incomingRaw.use_regex } : {}),
    ...(typeof incomingRaw.case_sensitive === "boolean" ? { case_sensitive: incomingRaw.case_sensitive } : {}),
    extensions: mergedExt,
  }

  return merged
}

function mergeLorebookLossless(
  incomingObj: Record<string, unknown>,
  existingObj: Record<string, unknown> | undefined,
  fallbackName: string,
): CharacterBook {
  const existingEntries = existingObj ? extractRawBookEntries(existingObj) : []
  const existingByKey = new Map<string, CharacterBookEntry>()
  for (const entry of existingEntries) {
    const key = entryKeyForMerge(entry as Record<string, unknown>)
    if (key && !existingByKey.has(key)) existingByKey.set(key, entry)
  }

  const rawEntriesList = Array.isArray(incomingObj.entries)
    ? incomingObj.entries
    : asRecord(incomingObj.entries)
      ? Object.values(incomingObj.entries as Record<string, unknown>)
      : undefined
  if (!rawEntriesList) {
    throw new Error("Invalid lorebook: `entries` must be an array")
  }

  const entries: CharacterBookEntry[] = rawEntriesList.map((rawItem, idx) => {
    const rec = asRecord(rawItem)
    if (!rec) {
      throw new Error(`Invalid lorebook entry at index ${idx}: expected object`)
    }
    const key = entryKeyForMerge(rec)
    const matchedExisting = key ? existingByKey.get(key) : undefined
    return mergeLorebookEntryLossless(rec, matchedExisting, idx)
  })

  const existingUnknown: Record<string, unknown> = {}
  if (existingObj) {
    for (const [k, v] of Object.entries(existingObj)) {
      if (!KNOWN_LOREBOOK_KEYS.has(k)) existingUnknown[k] = structuredClone(v)
    }
  }
  const incomingUnknown: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(incomingObj)) {
    if (!KNOWN_LOREBOOK_KEYS.has(k)) incomingUnknown[k] = structuredClone(v)
  }

  const existingExt = asRecord(existingObj?.extensions)
    ? structuredClone(existingObj!.extensions as Record<string, unknown>)
    : {}
  const incomingExt = asRecord(incomingObj.extensions)
    ? structuredClone(incomingObj.extensions as Record<string, unknown>)
    : {}

  const scanDepth = optionalFiniteNumber(incomingObj.scan_depth, "scan_depth")
  const tokenBudget = optionalFiniteNumber(incomingObj.token_budget, "token_budget")
  const name =
    typeof incomingObj.name === "string" && incomingObj.name.trim()
      ? incomingObj.name.trim()
      : typeof existingObj?.name === "string" && existingObj.name.trim()
        ? existingObj.name.trim()
        : fallbackName

  return {
    ...existingUnknown,
    ...incomingUnknown,
    name,
    ...(typeof incomingObj.description === "string"
      ? { description: incomingObj.description }
      : typeof existingObj?.description === "string"
        ? { description: existingObj.description }
        : {}),
    ...(scanDepth !== undefined
      ? { scan_depth: scanDepth }
      : typeof existingObj?.scan_depth === "number"
        ? { scan_depth: existingObj.scan_depth }
        : {}),
    ...(tokenBudget !== undefined
      ? { token_budget: tokenBudget }
      : typeof existingObj?.token_budget === "number"
        ? { token_budget: existingObj.token_budget }
        : {}),
    ...(typeof incomingObj.recursive_scanning === "boolean"
      ? { recursive_scanning: incomingObj.recursive_scanning }
      : typeof existingObj?.recursive_scanning === "boolean"
        ? { recursive_scanning: existingObj.recursive_scanning }
        : {}),
    extensions: { ...existingExt, ...incomingExt },
    entries,
  }
}

// ---------------------------------------------------------------------------
// CCv3 Card Normalization & Lossless Merge
// ---------------------------------------------------------------------------

function normalizeRegexScripts(raw: unknown): CardRegexScriptDto[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(asRecord(item)))
    .map((item, idx) => ({
      ...structuredClone(item),
      id: typeof item.id === "string" && item.id.trim() ? item.id : `regex_${idx}`,
      scriptName:
        typeof item.scriptName === "string" && item.scriptName.trim()
          ? item.scriptName
          : typeof item.id === "string" && item.id.trim()
            ? item.id
            : `Regex ${idx + 1}`,
      findRegex: typeof item.findRegex === "string" ? item.findRegex : "",
      replaceString: typeof item.replaceString === "string" ? item.replaceString : "",
      placement: Array.isArray(item.placement)
        ? item.placement.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
        : [RegexPlacement.AI_OUTPUT],
      ...(Array.isArray(item.trimStrings) ? { trimStrings: item.trimStrings.map(String) } : {}),
      ...(typeof item.disabled === "boolean" ? { disabled: item.disabled } : {}),
      ...(typeof item.markdownOnly === "boolean" ? { markdownOnly: item.markdownOnly } : {}),
      ...(typeof item.promptOnly === "boolean" ? { promptOnly: item.promptOnly } : {}),
      ...(typeof item.runOnEdit === "boolean" ? { runOnEdit: item.runOnEdit } : {}),
      ...(typeof item.substituteRegex === "number" ? { substituteRegex: item.substituteRegex } : {}),
      ...(item.minDepth !== undefined ? { minDepth: item.minDepth as number | null } : {}),
      ...(item.maxDepth !== undefined ? { maxDepth: item.maxDepth as number | null } : {}),
    }))
}

function buildCardAssetResponse(
  dir: string,
  realRoot: string,
  absolutePath: string,
  relativePath: string,
  rawDoc: Record<string, unknown>,
): GetCardAssetResponse {
  const cardV3 = normalizeToV3(rawDoc)
  const stat = fs.statSync(absolutePath)
  const rawExtensions = structuredClone((cardV3.data.extensions ?? {}) as Record<string, unknown>)

  const rawTopLevelFields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(rawDoc)) {
    if (!KNOWN_TOP_CARD_KEYS.has(key)) {
      rawTopLevelFields[key] = structuredClone(value)
    }
  }

  const regexScripts = normalizeRegexScripts(cardV3.data.extensions?.regex_scripts)
  const characterBook = cardV3.data.character_book
    ? normalizeLorebookToDto(
        cardV3.data.character_book as unknown as Record<string, unknown>,
        cardV3.data.character_book.name ?? `${cardV3.data.name || "Character"} 世界书`,
      )
    : undefined

  const cardDto: CardDocumentDto = {
    spec: "chara_card_v3",
    spec_version: cardV3.spec_version || "3.0",
    name: cardV3.data.name,
    ...(typeof cardV3.data.nickname === "string" ? { nickname: cardV3.data.nickname } : {}),
    description: cardV3.data.description,
    personality: cardV3.data.personality,
    scenario: cardV3.data.scenario,
    first_mes: cardV3.data.first_mes,
    mes_example: cardV3.data.mes_example,
    creator_notes: cardV3.data.creator_notes,
    system_prompt: cardV3.data.system_prompt,
    post_history_instructions: cardV3.data.post_history_instructions,
    alternate_greetings: [...cardV3.data.alternate_greetings],
    ...(Array.isArray(cardV3.data.group_only_greetings)
      ? { group_only_greetings: [...cardV3.data.group_only_greetings] }
      : {}),
    tags: [...cardV3.data.tags],
    creator: cardV3.data.creator,
    character_version: cardV3.data.character_version,
    regexScripts,
    ...(characterBook ? { characterBook } : {}),
    extensions: rawExtensions,
  }

  const avatarAbs = resolveSiblingAvatarPng(absolutePath)
  let avatarRelativePath: string | undefined
  let avatarDataUrl: string | undefined
  if (avatarAbs && isWithinRoot(realRoot, fs.realpathSync.native(avatarAbs), false)) {
    avatarRelativePath = path.relative(realRoot, avatarAbs).split(path.sep).join("/")
    avatarDataUrl = `data:image/png;base64,${fs.readFileSync(avatarAbs).toString("base64")}`
  }

  return {
    ok: true,
    dir,
    relativePath,
    mtimeMs: stat.mtimeMs,
    card: cardDto,
    rawExtensions,
    rawTopLevelFields,
    regexScripts,
    ...(characterBook
      ? {
          characterBookSummary: {
            name: characterBook.name,
            entryCount: characterBook.entries.length,
          },
        }
      : {}),
    ...(avatarRelativePath ? { avatarRelativePath } : {}),
    ...(avatarDataUrl ? { avatarDataUrl } : {}),
  }
}

function mergeCardLossless(
  incomingCard: CardDocumentDto | Record<string, unknown>,
  existingRaw: Record<string, unknown> | undefined,
): CharacterCardV3 {
  const incomingObj = asRecord(incomingCard)
  if (!incomingObj) {
    throw new Error("Invalid card payload: expected object")
  }

  const incomingNestedData = asRecord(incomingObj.data)
  const incomingFields = incomingNestedData ?? incomingObj
  const existingData = asRecord(existingRaw?.data)

  // 1. Preserve unknown top-level vendor fields from existing file + incoming CCv3 wrapper
  const topLevelUnknown: Record<string, unknown> = {}
  if (existingRaw) {
    for (const [k, v] of Object.entries(existingRaw)) {
      if (!KNOWN_TOP_CARD_KEYS.has(k)) topLevelUnknown[k] = structuredClone(v)
    }
  }
  if (incomingNestedData) {
    for (const [k, v] of Object.entries(incomingObj)) {
      if (!KNOWN_TOP_CARD_KEYS.has(k)) topLevelUnknown[k] = structuredClone(v)
    }
  }

  // 2. Preserve unknown `data` fields from existing file + incoming payload
  const dataUnknown: Record<string, unknown> = {}
  if (existingData) {
    for (const [k, v] of Object.entries(existingData)) {
      if (!KNOWN_CARD_DATA_KEYS.has(k)) dataUnknown[k] = structuredClone(v)
    }
  }
  if (incomingNestedData) {
    for (const [k, v] of Object.entries(incomingNestedData)) {
      if (!KNOWN_CARD_DATA_KEYS.has(k)) dataUnknown[k] = structuredClone(v)
    }
  }

  // 3. Losslessly merge `data.extensions` (never drop untouched third-party keys!)
  const existingExtensions = asRecord(existingData?.extensions)
    ? structuredClone(existingData!.extensions as Record<string, unknown>)
    : {}
  const incomingExtensions = asRecord(incomingFields.extensions)
    ? structuredClone(incomingFields.extensions as Record<string, unknown>)
    : {}

  const mergedExtensions: Record<string, unknown> = {
    ...existingExtensions,
    ...incomingExtensions,
  }

  if (Array.isArray(incomingFields.regexScripts)) {
    mergedExtensions.regex_scripts = normalizeRegexScripts(incomingFields.regexScripts)
  } else if (Array.isArray(incomingExtensions.regex_scripts)) {
    mergedExtensions.regex_scripts = normalizeRegexScripts(incomingExtensions.regex_scripts)
  }

  const readString = (key: string, fallback = ""): string => {
    const val = incomingFields[key]
    if (typeof val === "string") return val
    const prev = existingData?.[key]
    return typeof prev === "string" ? prev : fallback
  }

  const readStringArray = (key: string): string[] => {
    if (Array.isArray(incomingFields[key])) return incomingFields[key].map(String)
    if (Array.isArray(existingData?.[key])) return (existingData![key] as unknown[]).map(String)
    return []
  }

  const cardName = readString("name").trim()
  if (!cardName) {
    throw new Error("Invalid card payload: `name` must not be empty")
  }

  // 4. Losslessly merge embedded `character_book` (or preserve existing if omitted)
  const incomingBookVal =
    incomingFields.characterBook !== undefined ? incomingFields.characterBook : incomingFields.character_book
  let mergedBook: CharacterBook | undefined
  if (incomingBookVal === null) {
    mergedBook = undefined
  } else if (asRecord(incomingBookVal)) {
    mergedBook = mergeLorebookLossless(
      incomingBookVal as Record<string, unknown>,
      asRecord(existingData?.character_book),
      `${cardName} 世界书`,
    )
  } else if (asRecord(existingData?.character_book)) {
    mergedBook = structuredClone(existingData!.character_book as unknown as CharacterBook)
  }

  const specVersion =
    typeof incomingObj.spec_version === "string" && incomingObj.spec_version.trim()
      ? incomingObj.spec_version
      : typeof existingRaw?.spec_version === "string" && existingRaw.spec_version.trim()
        ? existingRaw.spec_version
        : "3.0"

  const nextData: Record<string, unknown> = {
    ...dataUnknown,
    name: cardName,
    ...(typeof incomingFields.nickname === "string"
      ? { nickname: incomingFields.nickname }
      : typeof existingData?.nickname === "string"
        ? { nickname: existingData.nickname }
        : {}),
    description: readString("description"),
    personality: readString("personality"),
    scenario: readString("scenario"),
    first_mes: readString("first_mes"),
    mes_example: readString("mes_example"),
    creator_notes: readString("creator_notes"),
    system_prompt: readString("system_prompt"),
    post_history_instructions: readString("post_history_instructions"),
    alternate_greetings: readStringArray("alternate_greetings"),
    ...(Array.isArray(incomingFields.group_only_greetings)
      ? { group_only_greetings: incomingFields.group_only_greetings.map(String) }
      : Array.isArray(existingData?.group_only_greetings)
        ? { group_only_greetings: (existingData!.group_only_greetings as unknown[]).map(String) }
        : {}),
    tags: readStringArray("tags"),
    creator: readString("creator"),
    character_version: readString("character_version", "1.0"),
    modification_date: Math.floor(Date.now() / 1000),
    extensions: mergedExtensions,
    ...(mergedBook ? { character_book: mergedBook } : {}),
  }

  return normalizeToV3({
    ...topLevelUnknown,
    spec: "chara_card_v3",
    spec_version: specVersion,
    data: nextData,
  })
}

function decodeValidatedAvatarPng(rawBase64: string): Uint8Array {
  const trimmed = rawBase64.trim()
  if (!trimmed) {
    throw new Error("Invalid avatarBase64: payload must not be empty")
  }
  let base64Body = trimmed
  if (trimmed.startsWith("data:")) {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed)
    if (!match?.[1]) {
      throw new Error("Invalid avatarBase64: only PNG data URLs (data:image/png;base64,...) are supported")
    }
    base64Body = match[1]
  }
  const bytes = Buffer.from(base64Body.replace(/\s+/g, ""), "base64")
  if (bytes.byteLength === 0) {
    throw new Error("Invalid avatarBase64: decoded image is empty")
  }
  if (bytes.byteLength > MAX_AVATAR_BYTES) {
    throw new Error(`Invalid avatarBase64: PNG exceeds maximum size of ${MAX_AVATAR_BYTES} bytes (5 MiB)`)
  }
  if (!isPngBuffer(bytes)) {
    throw new Error("Invalid avatarBase64: bytes do not have a valid PNG signature")
  }
  return new Uint8Array(bytes)
}

// ---------------------------------------------------------------------------
// 1. GET /api/experimental/opentrope/assets
// ---------------------------------------------------------------------------

export async function listWorkspaceAssets(options?: { readonly dir?: string }): Promise<WorkspaceAssetsResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const realRoot = realpathOrResolved(dir)
  const seenCards = new Set<string>()
  const seenLorebooks = new Set<string>()
  const cards: WorkspaceAssetSummaryDto[] = []
  const lorebooks: WorkspaceAssetSummaryDto[] = []

  const addCardFile = (absPath: string, isProtagonist = false) => {
    if (!fs.existsSync(absPath)) return
    const stat = fs.statSync(absPath)
    if (!stat.isFile()) return
    const rel = path.relative(realRoot, absPath).split(path.sep).join("/")
    if (seenCards.has(rel)) return
    seenCards.add(rel)

    const raw = safeReadJsonRecord(absPath)
    let name = path.basename(absPath).replace(/\.card\.json$/i, "")
    let entryCount = 0
    let regexCount = 0
    let tags: readonly string[] = []
    let cardKind: WorkspaceAssetSummaryDto["cardKind"]

    if (raw) {
      try {
        const card = decodeCardFromJson(raw)
        if (card.data.name.trim()) name = card.data.name.trim()
        entryCount = card.data.character_book?.entries?.length ?? 0
        regexCount = Array.isArray(card.data.extensions?.regex_scripts) ? card.data.extensions.regex_scripts.length : 0
        tags = [...card.data.tags]
        const rawKind = card.data.extensions?.opentrope?.sourceCardKind
        if (rawKind === "single_character" || rawKind === "world_ensemble_host") {
          cardKind = rawKind
        }
      } catch {
        // Keep filename fallback
      }
    }

    cards.push({
      relativePath: rel,
      name,
      kind: "card",
      entryCount,
      regexCount,
      updatedAtMs: stat.mtimeMs,
      hasAvatar: Boolean(resolveSiblingAvatarPng(absPath)),
      tags,
      ...(isProtagonist ? { isProtagonist: true } : {}),
      ...(cardKind ? { cardKind } : {}),
    })
  }

  // Protagonist card + character & world card directories
  addCardFile(path.join(realRoot, "设定", "主角.card.json"), true)
  for (const folder of [
    path.join(realRoot, "设定", "角色卡"),
    path.join(realRoot, "设定", "角色"),
    path.join(realRoot, "设定", "世界观"),
  ]) {
    if (!fs.existsSync(folder)) continue
    for (const dirent of fs.readdirSync(folder, { withFileTypes: true })) {
      if (!dirent.isFile() || dirent.name.startsWith(".") || !dirent.name.toLowerCase().endsWith(".card.json")) {
        continue
      }
      addCardFile(path.join(folder, dirent.name))
    }
  }

  // Standalone lorebook directories
  for (const folder of [path.join(realRoot, "设定", "世界书"), path.join(realRoot, "设定", "世界观")]) {
    if (!fs.existsSync(folder)) continue
    for (const dirent of fs.readdirSync(folder, { withFileTypes: true })) {
      if (!dirent.isFile() || dirent.name.startsWith(".") || !dirent.name.toLowerCase().endsWith(".lorebook.json")) {
        continue
      }
      const absPath = path.join(folder, dirent.name)
      const stat = fs.statSync(absPath)
      const rel = path.relative(realRoot, absPath).split(path.sep).join("/")
      if (seenLorebooks.has(rel)) continue
      seenLorebooks.add(rel)

      const raw = safeReadJsonRecord(absPath)
      const fallbackName = dirent.name.replace(/\.lorebook\.json$/i, "")
      const name = typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim() : fallbackName
      const entryCount = raw ? extractRawBookEntries(raw).length : 0

      lorebooks.push({
        relativePath: rel,
        name,
        kind: "lorebook",
        entryCount,
        updatedAtMs: stat.mtimeMs,
      })
    }
  }

  cards.sort((a, b) => Number(Boolean(b.isProtagonist)) - Number(Boolean(a.isProtagonist)) || a.relativePath.localeCompare(b.relativePath, "zh-CN"))
  lorebooks.sort((a, b) => a.relativePath.localeCompare(b.relativePath, "zh-CN"))

  return {
    ok: true,
    dir,
    cards,
    lorebooks,
    assets: [...cards, ...lorebooks],
    updatedAt: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------------------
// 2. GET / PUT / DELETE /api/experimental/opentrope/assets/card
// ---------------------------------------------------------------------------

export async function getCardAsset(options: {
  readonly dir?: string
  readonly path: string
}): Promise<GetCardAssetResponse> {
  const target = resolveConfinedCardPath(options.dir ?? process.cwd(), options.path)
  if (!fs.existsSync(target.absolutePath)) {
    throw new Error(`Character card not found: ${target.relativePath}`)
  }
  const raw = safeReadJsonRecord(target.absolutePath)
  if (!raw) {
    throw new Error(`Invalid character card JSON at ${target.relativePath}`)
  }
  return buildCardAssetResponse(target.dir, target.realRoot, target.absolutePath, target.relativePath, raw)
}

export async function saveCardAsset(request: SaveCardAssetRequest): Promise<SaveCardAssetResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const incomingRecord = asRecord(request.card)
  if (!incomingRecord) {
    throw new Error("Invalid card payload: `card` must be an object")
  }
  const incomingData = asRecord(incomingRecord.data) ?? incomingRecord
  const rawName = typeof incomingData.name === "string" ? incomingData.name.trim() : ""

  const requestedPath = request.path?.trim()
  const rawFileStem = request.fileName?.trim().replace(/\.card\.json$/i, "") || rawName || "character"
  const safeStem = sanitizeFileSegment(rawFileStem) || "character"
  const effectiveRelPath = requestedPath || `设定/角色卡/${safeStem}.card.json`

  const target = resolveConfinedCardPath(dir, effectiveRelPath)
  const existed = fs.existsSync(target.absolutePath)
  const existingRaw = existed ? safeReadJsonRecord(target.absolutePath) : undefined

  const mergedCard = mergeCardLossless(request.card, existingRaw)

  if (request.avatarBase64 !== undefined) {
    const pngBytes = decodeValidatedAvatarPng(request.avatarBase64)
    const avatarPath = target.absolutePath.replace(/\.card\.json$/i, ".png")
    writeFileAtomically(avatarPath, pngBytes)
  } else if (request.clearAvatar === true) {
    const avatarPath = target.absolutePath.replace(/\.card\.json$/i, ".png")
    if (fs.existsSync(avatarPath) && isWithinRoot(target.realRoot, fs.realpathSync.native(avatarPath), false)) {
      fs.unlinkSync(avatarPath)
    }
  }

  writeFileAtomically(target.absolutePath, `${JSON.stringify(mergedCard, null, 2)}\n`)

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir: target.dir,
    reason: "asset-card-saved",
    payload: {
      relativePath: target.relativePath,
      name: mergedCard.data.name,
      created: !existed,
    },
  })

  const response = buildCardAssetResponse(
    target.dir,
    target.realRoot,
    target.absolutePath,
    target.relativePath,
    mergedCard as unknown as Record<string, unknown>,
  )
  return {
    ...response,
    created: !existed,
  }
}

export async function deleteCardAsset(request: DeleteCardAssetRequest): Promise<DeleteCardAssetResponse> {
  const target = resolveConfinedCardPath(request.dir ?? process.cwd(), request.path)
  if (!fs.existsSync(target.absolutePath)) {
    throw new Error(`Character card not found: ${target.relativePath}`)
  }
  if (!fs.statSync(target.absolutePath).isFile()) {
    throw new Error(`Invalid card path: "${target.relativePath}" is not a regular file`)
  }

  fs.unlinkSync(target.absolutePath)

  let deletedAvatar = false
  if (request.deleteAvatar === true) {
    const avatarPath = target.absolutePath.replace(/\.card\.json$/i, ".png")
    if (fs.existsSync(avatarPath) && isWithinRoot(target.realRoot, fs.realpathSync.native(avatarPath), false)) {
      fs.unlinkSync(avatarPath)
      deletedAvatar = true
    }
  }

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir: target.dir,
    reason: "asset-card-deleted",
    payload: { relativePath: target.relativePath, deletedAvatar },
  })

  return {
    ok: true,
    dir: target.dir,
    relativePath: target.relativePath,
    deletedAvatar,
  }
}

// ---------------------------------------------------------------------------
// 3. GET / PUT / DELETE /api/experimental/opentrope/assets/lorebook
// ---------------------------------------------------------------------------

export async function getLorebookAsset(options: {
  readonly dir?: string
  readonly path: string
}): Promise<GetLorebookAssetResponse> {
  const target = resolveConfinedLorebookPath(options.dir ?? process.cwd(), options.path)
  if (!fs.existsSync(target.absolutePath)) {
    throw new Error(`Lorebook not found: ${target.relativePath}`)
  }
  const raw = safeReadJsonRecord(target.absolutePath)
  if (!raw) {
    throw new Error(`Invalid lorebook JSON at ${target.relativePath}`)
  }
  const stat = fs.statSync(target.absolutePath)
  const fallbackName = path.basename(target.relativePath).replace(/\.lorebook\.json$/i, "")
  const lorebook = normalizeLorebookToDto(raw, fallbackName)
  return {
    ok: true,
    dir: target.dir,
    relativePath: target.relativePath,
    mtimeMs: stat.mtimeMs,
    lorebook,
    rawExtensions: structuredClone(lorebook.extensions),
  }
}

export async function saveLorebookAsset(request: SaveLorebookAssetRequest): Promise<SaveLorebookAssetResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const incomingObj = asRecord(request.lorebook)
  if (!incomingObj) {
    throw new Error("Invalid lorebook payload: `lorebook` must be an object")
  }
  const rawName = typeof incomingObj.name === "string" ? incomingObj.name.trim() : ""
  const requestedPath = request.path?.trim()
  const rawStem = request.fileName?.trim().replace(/\.lorebook\.json$/i, "") || rawName || "worldbook"
  const safeStem = sanitizeFileSegment(rawStem) || "worldbook"
  const effectiveRelPath = requestedPath || `设定/世界书/${safeStem}.lorebook.json`

  const target = resolveConfinedLorebookPath(dir, effectiveRelPath)
  const existed = fs.existsSync(target.absolutePath)
  const existingObj = existed ? safeReadJsonRecord(target.absolutePath) : undefined
  const fallbackName = path.basename(target.relativePath).replace(/\.lorebook\.json$/i, "")

  const mergedBook = mergeLorebookLossless(incomingObj, existingObj, fallbackName)
  writeFileAtomically(target.absolutePath, `${JSON.stringify(mergedBook, null, 2)}\n`)
  const stat = fs.statSync(target.absolutePath)

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir: target.dir,
    reason: "asset-lorebook-saved",
    payload: {
      relativePath: target.relativePath,
      name: mergedBook.name ?? fallbackName,
      entryCount: mergedBook.entries.length,
      created: !existed,
    },
  })
  openTropeEventHub.emit({
    type: "opentrope.switches.updated",
    dir: target.dir,
    reason: "asset-lorebook-saved",
    payload: { relativePath: target.relativePath },
  })

  const dto = normalizeLorebookToDto(mergedBook as unknown as Record<string, unknown>, fallbackName)
  return {
    ok: true,
    dir: target.dir,
    relativePath: target.relativePath,
    mtimeMs: stat.mtimeMs,
    created: !existed,
    lorebook: dto,
    rawExtensions: structuredClone(dto.extensions),
  }
}

export async function deleteLorebookAsset(request: DeleteLorebookAssetRequest): Promise<DeleteLorebookAssetResponse> {
  const target = resolveConfinedLorebookPath(request.dir ?? process.cwd(), request.path)
  if (!fs.existsSync(target.absolutePath)) {
    throw new Error(`Lorebook not found: ${target.relativePath}`)
  }
  if (!fs.statSync(target.absolutePath).isFile()) {
    throw new Error(`Invalid lorebook path: "${target.relativePath}" is not a regular file`)
  }

  fs.unlinkSync(target.absolutePath)

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir: target.dir,
    reason: "asset-lorebook-deleted",
    payload: { relativePath: target.relativePath },
  })
  openTropeEventHub.emit({
    type: "opentrope.switches.updated",
    dir: target.dir,
    reason: "asset-lorebook-deleted",
    payload: { relativePath: target.relativePath },
  })

  return {
    ok: true,
    dir: target.dir,
    relativePath: target.relativePath,
  }
}

// ---------------------------------------------------------------------------
// 4. POST /api/experimental/opentrope/assets/validate
// ---------------------------------------------------------------------------

function diagnoseRegexCompileError(findRegex: string): string {
  const trimmed = findRegex.trim()
  if (!trimmed) return "findRegex must not be empty"
  const match = trimmed.match(SLASH_REGEX_RE)
  try {
    if (match) {
      new RegExp(match[1]!, match[2] ?? "")
    } else {
      new RegExp(findRegex, "g")
    }
    return "Invalid regular expression"
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

function validateRegexScript(request: ValidateRegexAssetRequest): ValidateAssetResponse {
  const sampleText = typeof request.sampleText === "string" ? request.sampleText : ""
  const findRegex = typeof request.findRegex === "string" ? request.findRegex : ""
  const replaceString = typeof request.replaceString === "string" ? request.replaceString : ""

  if (!findRegex.trim()) {
    return {
      ok: false,
      kind: "regex",
      matched: false,
      output: sampleText,
      error: "findRegex must not be empty",
    }
  }

  const compiled = compileRegexString(findRegex)
  if (!compiled) {
    return {
      ok: false,
      kind: "regex",
      matched: false,
      output: sampleText,
      error: diagnoseRegexCompileError(findRegex),
    }
  }

  compiled.lastIndex = 0
  const matched = compiled.test(sampleText)

  const script: RegexScript = {
    id: "studio-validate",
    scriptName: "Studio Regex Test",
    findRegex,
    replaceString,
    placement: [RegexPlacement.AI_OUTPUT],
    ...(Array.isArray(request.trimStrings) ? { trimStrings: [...request.trimStrings] } : {}),
  }

  const output =
    sampleText.length > 0
      ? applyRegexScript(sampleText, script, { placement: RegexPlacement.AI_OUTPUT })
      : matched
        ? sampleText.replace(compiled, replaceString)
        : sampleText

  return {
    ok: true,
    kind: "regex",
    matched,
    output,
  }
}

function loadWorkspaceVariablesForEjs(dir: string): Record<string, unknown> {
  const dbPath = path.join(dir, "追踪", "state.db")
  if (fs.existsSync(dbPath)) {
    const sidecar = safeReadJsonRecord(path.join(dir, ".opentrope", "session-state.json"))
    const requestedBranch =
      typeof sidecar?.activeBranchId === "string" && sidecar.activeBranchId.trim()
        ? sidecar.activeBranchId.trim()
        : MAIN_BRANCH_ID
    const store = new StoryStateStore({ projectRoot: dir, autoSyncFiles: false })
    try {
      const branch =
        store.getBranch(requestedBranch) ??
        store.getBranchByName(requestedBranch) ??
        store.resolveBranch(MAIN_BRANCH_ID)
      const head = store.getBranchHead(branch.id)
      return structuredClone(head.variables as Record<string, unknown>)
    } finally {
      store.close()
    }
  }
  return safeReadJsonRecord(path.join(dir, "追踪", "variables.current.json")) ?? {}
}

async function validateEjsSandbox(request: ValidateEjsAssetRequest): Promise<ValidateAssetResponse> {
  if (typeof request.template !== "string") {
    throw new Error("Invalid EJS validation request: `template` must be a string")
  }
  const dir = resolveWorkspaceDir(request.dir)
  const workspaceVars = loadWorkspaceVariablesForEjs(dir)
  const overrideVars = asRecord(request.variables) ?? {}

  const mergedVars: Record<string, unknown> = {
    ...workspaceVars,
    ...overrideVars,
  }
  const wsStatData = asRecord(workspaceVars.stat_data)
  const ovStatData = asRecord(overrideVars.stat_data)
  if (wsStatData && ovStatData) {
    mergedVars.stat_data = { ...wsStatData, ...ovStatData }
  }

  const protagonistRaw = safeReadJsonRecord(path.join(dir, "设定", "主角.card.json"))
  const protagonistData = asRecord(protagonistRaw?.data)
  const userName = typeof protagonistData?.name === "string" && protagonistData.name.trim() ? protagonistData.name.trim() : "主角"

  const evalRes = await renderEjsTemplate(request.template, {
    initialVars: mergedVars,
    user: userName,
    timeoutMs: 500,
  })

  const warnings: string[] = []
  if (evalRes.timedOut) {
    warnings.push("EJS execution timed out under the 500ms QuickJS WASM sandbox limit.")
  }
  if (evalRes.memoryExceeded) {
    warnings.push("EJS execution exceeded the QuickJS WASM sandbox memory/stack limit.")
  }
  if (evalRes.mutations.length > 0) {
    warnings.push(`Dry-run validation captured ${evalRes.mutations.length} variable mutation(s) without persisting state.`)
  }

  return {
    ok: evalRes.ok,
    kind: "ejs",
    rendered: evalRes.output,
    warnings,
    ...(evalRes.error ? { error: evalRes.error } : {}),
    ...(evalRes.timedOut ? { timedOut: true } : {}),
    ...(evalRes.memoryExceeded ? { memoryExceeded: true } : {}),
    durationMs: evalRes.durationMs,
  }
}

export async function validateWorkspaceAsset(request: ValidateAssetRequest): Promise<ValidateAssetResponse> {
  if (request.kind === "regex") {
    return validateRegexScript(request)
  }
  if (request.kind === "ejs") {
    return validateEjsSandbox(request)
  }
  throw new Error(`Invalid validation kind: expected "regex" or "ejs"`)
}
