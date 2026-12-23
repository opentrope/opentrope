/**
 * @opentrope/story-core — Novel Manuscript Importer (`opentrope import-manuscript`)
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Splits plain-text or Markdown novel manuscripts (single file or directory of
 * files in natural filename order) into standard `正文/第XXX章_标题.md` chapters,
 * auto-initializes long-mode workspaces, commits per-chapter snapshots in
 * `@opentrope/story-state`, and optionally runs `chapter-extractor` on the
 * `logistics` slot to reverse-engineer CCv3 character cards, a Lorebook (written
 * via `projectCardToWorkspace` + `writeProjectedWorkspace`), `大纲/大纲.md` with
 * per-chapter outlines, and an initial variable tree.
 */

import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  MAIN_BRANCH_ID,
  StoryStateStore,
  SummaryEngine,
  createDefaultNovelSchema,
  type CharacterStateRecord,
  type ForeshadowingItem,
  type JsonObject,
  type VariableTree,
} from "@opentrope/story-state"
import {
  computeEntryFingerprint,
  projectCardToWorkspace,
  writeProjectedWorkspace,
  type CharacterBook,
  type CharacterBookEntry,
  type CharacterCardV3,
  type ProjectedWorkspacePlan,
} from "@opentrope/tavern-compat"
import { parseChineseOrArabicNumber } from "../pipeline/chapter-autosave.ts"
import {
  buildChapterFilePath,
  countChineseProseChars,
  ensureChapterHeading,
  padChapterNumber,
  sanitizeFileSegment,
} from "../pipeline/stream-to-disk.ts"
import { TemplateLoader } from "../registry/template-loader.ts"
import {
  MANUSCRIPT_SUPPORTED_EXT_RE,
  decodeManuscriptBytes,
  detectManuscriptFormat,
  parseDocxManuscript,
  parseEpubManuscript,
  type ManuscriptDetectedEncoding,
  type ManuscriptDetectedFormat,
  type ManuscriptEncodingOption,
  type ParsedDocumentSection,
} from "./manuscript-formats.ts"

const MANUSCRIPT_CHAPTER_HEADING_RE =
  /^(#{1,3}\s*)?第\s*([0-9]+|[零〇一二两三四五六七八九十百千万]+)\s*章(?:(?:\s*[:：\-—·_|、]+\s*|\s+|(?=[《]))(.*))?$/

const FILENAME_CHAPTER_RE =
  /^第\s*([0-9]+|[零〇一二两三四五六七八九十百千万]+)\s*章(?:[\s_.\-—·:：、]+(.*))?$/

const EXISTING_CHAPTER_FILE_RE =
  /^第\s*([0-9]+|[零〇一二两三四五六七八九十百千万]+)\s*章(?:[\s_.\-—·:：、]+(.*))?\.md$/i

const MARKDOWN_HEADING_RE = /^(#{1,2})\s+(.+?)\s*#*$/
const FENCE_LINE_RE = /^\s*(?:```|~~~)/
const SUPPORTED_EXT_RE = MANUSCRIPT_SUPPORTED_EXT_RE

const BATCH_MAX_CHAPTERS = 3
const BATCH_MAX_CHARS = 16_000
const SINGLE_CHAPTER_EXCERPT_LIMIT = 8_000

export interface SplitChapter {
  readonly chapterNumber: number
  readonly chapterTitle: string
  readonly body: string
  readonly sourceFile?: string
}

export interface SplitManuscriptOptions {
  readonly splitRegex?: string
  readonly fallbackTitle?: string
  readonly sourceFile?: string
}

export interface SplitManuscriptResult {
  readonly chapters: readonly SplitChapter[]
  readonly inferredTitle?: string
  readonly matchedRule: "custom_regex" | "chinese_chapter" | "markdown_heading" | "single_fallback"
}

export interface InlineManuscriptFileInput {
  readonly name: string
  readonly content: string
}

export interface ExtractedCharacterProfile {
  readonly name: string
  readonly aliases?: readonly string[]
  readonly roleSlot?: string
  readonly isProtagonist?: boolean
  readonly description: string
  readonly personality?: string
  readonly speechStyle?: string
  readonly openingGreeting?: string
  readonly exampleDialogue?: string
}

export interface ExtractedWorldEntry {
  readonly title: string
  readonly category?: "faction" | "rule" | "location" | "system" | "event" | "style"
  readonly keys?: readonly string[]
  readonly content: string
  readonly constant?: boolean
}

export interface ExtractedChapterOutline {
  readonly chapterNumber: number
  readonly chapterTitle?: string
  readonly summary: string
  readonly keyEvents?: readonly string[]
  readonly characters?: readonly string[]
}

export interface ExtractedInitialVariablesInput {
  readonly storyTime?: string
  readonly scene?: string
  readonly writingStyle?: string
  readonly characters?: Readonly<
    Record<
      string,
      {
        readonly identity?: string
        readonly location?: string
        readonly goal?: string
        readonly state?: string
        readonly resources?: readonly string[]
      }
    >
  >
  readonly foreshadowing?: readonly {
    readonly id?: string
    readonly summary: string
    readonly plantedChapter?: number
    readonly plannedChapter?: number | null
  }[]
  readonly longTermConstraints?: readonly string[]
  readonly nextChapterCommitments?: readonly string[]
  readonly extra?: Readonly<Record<string, unknown>>
}

export interface ManuscriptExtractionPayload {
  readonly genre?: string
  readonly premise?: string
  readonly worldOverview?: string
  readonly characters: readonly ExtractedCharacterProfile[]
  readonly worldEntries: readonly ExtractedWorldEntry[]
  readonly chapterOutlines: readonly ExtractedChapterOutline[]
  readonly initialVariables?: ExtractedInitialVariablesInput
}

export type ManuscriptLlmExtractor = (prompt: string, systemPrompt: string) => Promise<string>

export type SkippedChapterReason =
  | "before_from_chapter"
  | "already_imported_identical"
  | "existing_chapter_preserved"

export interface SkippedManuscriptChapter {
  readonly chapterNumber: number
  readonly chapterTitle: string
  readonly relativePath: string
  readonly reason: SkippedChapterReason
}

export interface ExistingWorkspaceChapter {
  readonly chapterNumber: number
  readonly chapterTitle: string
  readonly filePath: string
  readonly relativePath: string
  readonly contentHash: string
}

export interface ManuscriptImportOptions {
  /** Local `.txt`/`.md`/`.epub`/`.docx` file path OR directory path containing manuscript files. */
  readonly sourcePath?: string
  /** Optional inline manuscript text (used for remote/in-memory invocations). */
  readonly manuscriptContent?: string
  /** Optional base64-encoded binary manuscript file (`.epub`, `.docx`, or raw `.txt`/`.md` bytes). */
  readonly manuscriptBase64?: string
  /** Original filename hint for `manuscriptBase64` (used to detect format and default title). */
  readonly manuscriptFilename?: string
  /** Optional inline file list (used when forwarding directory input over HTTP). */
  readonly manuscriptFiles?: readonly InlineManuscriptFileInput[]
  readonly targetDir: string
  readonly title?: string
  readonly splitRegex?: string
  readonly encoding?: ManuscriptEncodingOption
  /** Renumber incoming chapters sequentially starting at `maxExistingChapterNumber + 1`. */
  readonly append?: boolean
  /** Start importing from chapter number N onward (1-based). */
  readonly fromChapter?: number
  readonly protagonistName?: string
  readonly deterministic?: boolean
  /** Optional LLM completion callback routed to the `logistics` slot for `chapter-extractor`. */
  readonly chapterExtractor?: ManuscriptLlmExtractor
  /** Resolved `providerID/modelID` string for reporting in result metadata. */
  readonly resolvedModel?: string
  readonly templateLoader?: TemplateLoader
}

export interface ImportedManuscriptChapter {
  readonly chapterNumber: number
  readonly chapterTitle: string
  readonly filePath: string
  readonly relativePath: string
  readonly outlinePath?: string
  readonly snapshotId: string
  readonly charCount: number
  readonly sourceFile?: string
}

export interface ManuscriptImportResult {
  readonly ok: true
  readonly dir: string
  readonly title: string
  readonly initializedWorkspace: boolean
  readonly sourceKind: "file" | "directory" | "inline"
  readonly sourceFiles: readonly string[]
  readonly chapters: readonly ImportedManuscriptChapter[]
  readonly skippedChapters: readonly SkippedManuscriptChapter[]
  readonly detectedEncoding: ManuscriptDetectedEncoding
  readonly detectedFormat: ManuscriptDetectedFormat
  readonly incremental: boolean
  readonly usedLlm: boolean
  readonly resolvedModel?: string
  readonly reverseEngineered: boolean
  readonly writtenCardFiles: readonly string[]
  readonly writtenLorebookFiles: readonly string[]
  readonly writtenOutlineFiles: readonly string[]
  readonly outlinePath?: string
  readonly variablesPath?: string
  readonly warnings: readonly string[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function normalizeTextInput(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
}

function cleanHeadingTitle(raw: string | undefined): string {
  if (!raw) return ""
  const trimmed = raw.trim().replace(/\s*#+\s*$/, "").trim()
  if (trimmed.startsWith("《") && trimmed.endsWith("》") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function extractChapterNumFromFilename(filename: string): number | null {
  const stem = filename.replace(SUPPORTED_EXT_RE, "").trim()
  const match = FILENAME_CHAPTER_RE.exec(stem)
  if (match?.[1]) return parseChineseOrArabicNumber(match[1])
  return null
}

function tokenizeNaturalSegments(value: string): Array<string | number> {
  const tokens: Array<string | number> = []
  const re = /(\d+)|(\D+)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(value)) !== null) {
    if (match[1] !== undefined) {
      tokens.push(Number.parseInt(match[1], 10))
    } else if (match[2] !== undefined) {
      tokens.push(match[2].toLowerCase())
    }
  }
  return tokens
}

/**
 * Natural filename comparator supporting both Arabic digits (`ch2.txt` < `ch10.txt`,
 * `第2章.md` < `第10章.md`) and Chinese chapter numerals (`第二章.txt` < `第十章.txt`).
 */
export function compareNaturalFilenames(a: string, b: string): number {
  const chA = extractChapterNumFromFilename(a)
  const chB = extractChapterNumFromFilename(b)
  if (chA !== null && chB !== null && chA !== chB) {
    return chA - chB
  }

  const tokensA = tokenizeNaturalSegments(a)
  const tokensB = tokenizeNaturalSegments(b)
  const len = Math.min(tokensA.length, tokensB.length)

  for (let i = 0; i < len; i += 1) {
    const ta = tokensA[i]
    const tb = tokensB[i]
    if (typeof ta === "number" && typeof tb === "number") {
      if (ta !== tb) return ta - tb
      continue
    }
    if (typeof ta === "number") return -1
    if (typeof tb === "number") return 1
    const cmp = ta.localeCompare(tb, "zh-CN")
    if (cmp !== 0) return cmp
  }

  if (tokensA.length !== tokensB.length) return tokensA.length - tokensB.length
  return a.localeCompare(b, "zh-CN")
}

export function compileSplitRegex(pattern: string): RegExp {
  const trimmed = pattern.trim()
  if (!trimmed) {
    throw new Error("Invalid --split-regex pattern: pattern must not be empty")
  }
  try {
    return new RegExp(trimmed)
  } catch (err) {
    throw new Error(
      `Invalid --split-regex pattern "${pattern}": ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

function parseChineseChapterLine(line: string): { readonly chapterNumber: number; readonly chapterTitle: string } | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const match = MANUSCRIPT_CHAPTER_HEADING_RE.exec(trimmed)
  if (!match?.[2]) return null
  const num = parseChineseOrArabicNumber(match[2])
  if (num === null) return null
  return {
    chapterNumber: num,
    chapterTitle: cleanHeadingTitle(match[3]),
  }
}

interface DetectedHeadingMarker {
  readonly lineIndex: number
  readonly chapterNumber: number | null
  readonly title: string
  readonly markdownLevel?: 1 | 2
}

function sliceChaptersFromMarkers(
  lines: readonly string[],
  markers: readonly DetectedHeadingMarker[],
  sourceFile?: string,
): SplitChapter[] {
  const chapters: SplitChapter[] = []
  const usedNumbers = new Set<number>()
  let nextSeq = 1

  for (let i = 0; i < markers.length; i += 1) {
    const marker = markers[i]
    const nextLineIdx = i + 1 < markers.length ? markers[i + 1].lineIndex : lines.length
    const body = lines.slice(marker.lineIndex + 1, nextLineIdx).join("\n").trim()

    let chapterNumber: number
    if (marker.chapterNumber !== null && marker.chapterNumber > 0 && !usedNumbers.has(marker.chapterNumber)) {
      chapterNumber = marker.chapterNumber
      nextSeq = Math.max(nextSeq, chapterNumber + 1)
    } else {
      while (usedNumbers.has(nextSeq)) nextSeq += 1
      chapterNumber = nextSeq
      nextSeq += 1
    }
    usedNumbers.add(chapterNumber)

    chapters.push({
      chapterNumber,
      chapterTitle: marker.title,
      body,
      ...(sourceFile ? { sourceFile } : {}),
    })
  }

  return chapters
}

/**
 * Splits raw manuscript text into chapters using:
 * 1. Custom `--split-regex` (when supplied),
 * 2. `第N章` (Arabic or Chinese numerals, with optional `#` prefix and title),
 * 3. Markdown `# ` / `## ` headings (skipping a standalone `# Book Title` header),
 * 4. Single-chapter fallback when no headings match.
 */
export function splitManuscriptText(
  rawContent: string,
  options: SplitManuscriptOptions = {},
): SplitManuscriptResult {
  const normalized = normalizeTextInput(rawContent)
  const lines = normalized.split("\n")

  // Track fenced Markdown code blocks so `# comment` inside code blocks is ignored
  const insideFence = new Array<boolean>(lines.length).fill(false)
  let inFence = false
  for (let i = 0; i < lines.length; i += 1) {
    if (FENCE_LINE_RE.test(lines[i])) {
      inFence = !inFence
      insideFence[i] = true
      continue
    }
    insideFence[i] = inFence
  }

  // 1. Custom regex takes strict precedence
  if (options.splitRegex !== undefined) {
    const regex = compileSplitRegex(options.splitRegex)
    const customMarkers: DetectedHeadingMarker[] = []

    for (let i = 0; i < lines.length; i += 1) {
      if (insideFence[i]) continue
      const trimmed = lines[i].trim()
      if (!trimmed) continue
      const match = regex.exec(trimmed)
      if (!match) continue

      const chineseParsed = parseChineseChapterLine(trimmed)
      if (chineseParsed) {
        customMarkers.push({
          lineIndex: i,
          chapterNumber: chineseParsed.chapterNumber,
          title: chineseParsed.chapterTitle,
        })
        continue
      }

      const capturedGroups = match.slice(1).filter((g): g is string => typeof g === "string" && g.trim().length > 0)
      let chapterNumber: number | null = null
      let title = ""
      if (capturedGroups.length >= 2) {
        const parsedFirst = parseChineseOrArabicNumber(capturedGroups[0])
        if (parsedFirst !== null) {
          chapterNumber = parsedFirst
          title = cleanHeadingTitle(capturedGroups[capturedGroups.length - 1])
        } else {
          title = cleanHeadingTitle(capturedGroups[capturedGroups.length - 1])
        }
      } else if (capturedGroups.length === 1) {
        const parsedOnly = parseChineseOrArabicNumber(capturedGroups[0])
        if (parsedOnly !== null) {
          chapterNumber = parsedOnly
          const remainder = trimmed.slice(match.index + match[0].length).replace(/^[\s:：\-—·_|、]+/, "")
          title = cleanHeadingTitle(remainder)
        } else {
          title = cleanHeadingTitle(capturedGroups[0])
        }
      } else {
        title = cleanHeadingTitle(trimmed.replace(/^#{1,6}\s+/, ""))
      }

      customMarkers.push({ lineIndex: i, chapterNumber, title })
    }

    if (customMarkers.length > 0) {
      return {
        chapters: sliceChaptersFromMarkers(lines, customMarkers, options.sourceFile),
        matchedRule: "custom_regex",
      }
    }

    const body = normalized.trim()
    return {
      chapters: body
        ? [
            {
              chapterNumber: 1,
              chapterTitle: options.fallbackTitle?.trim() || "第1章",
              body,
              ...(options.sourceFile ? { sourceFile: options.sourceFile } : {}),
            },
          ]
        : [],
      matchedRule: "single_fallback",
    }
  }

  // 2. Built-in `第N章` headings (Arabic & Chinese numerals)
  const chineseMarkers: DetectedHeadingMarker[] = []
  const markdownMarkers: DetectedHeadingMarker[] = []

  for (let i = 0; i < lines.length; i += 1) {
    if (insideFence[i]) continue
    const trimmed = lines[i].trim()
    if (!trimmed) continue

    const chParsed = parseChineseChapterLine(trimmed)
    if (chParsed) {
      chineseMarkers.push({
        lineIndex: i,
        chapterNumber: chParsed.chapterNumber,
        title: chParsed.chapterTitle,
      })
      continue
    }

    const mdMatch = MARKDOWN_HEADING_RE.exec(trimmed)
    if (mdMatch) {
      const level: 1 | 2 = mdMatch[1] === "##" ? 2 : 1
      const title = cleanHeadingTitle(mdMatch[2])
      if (title) {
        markdownMarkers.push({
          lineIndex: i,
          chapterNumber: null,
          title,
          markdownLevel: level,
        })
      }
    }
  }

  if (chineseMarkers.length > 0) {
    const firstMarkerLine = chineseMarkers[0].lineIndex
    const leadingMdH1 = markdownMarkers.find((m) => m.markdownLevel === 1 && m.lineIndex < firstMarkerLine)
    return {
      chapters: sliceChaptersFromMarkers(lines, chineseMarkers, options.sourceFile),
      ...(leadingMdH1 ? { inferredTitle: leadingMdH1.title } : {}),
      matchedRule: "chinese_chapter",
    }
  }

  // 3. Built-in Markdown `# ` / `## ` headings
  if (markdownMarkers.length > 0) {
    let effectiveMarkers = markdownMarkers
    let inferredTitle: string | undefined

    const first = markdownMarkers[0]
    const h2Markers = markdownMarkers.filter((m) => m.markdownLevel === 2)
    if (first.markdownLevel === 1 && h2Markers.length > 0) {
      const textBetweenH1AndFirstH2 = lines
        .slice(first.lineIndex + 1, h2Markers[0].lineIndex)
        .join("\n")
        .trim()
      if (!textBetweenH1AndFirstH2) {
        inferredTitle = first.title
        effectiveMarkers = h2Markers
      }
    }

    return {
      chapters: sliceChaptersFromMarkers(lines, effectiveMarkers, options.sourceFile),
      ...(inferredTitle ? { inferredTitle } : {}),
      matchedRule: "markdown_heading",
    }
  }

  // 4. Single-chapter fallback
  const body = normalized.trim()
  if (!body) {
    return { chapters: [], matchedRule: "single_fallback" }
  }
  return {
    chapters: [
      {
        chapterNumber: 1,
        chapterTitle: options.fallbackTitle?.trim() || "正文",
        body,
        ...(options.sourceFile ? { sourceFile: options.sourceFile } : {}),
      },
    ],
    matchedRule: "single_fallback",
  }
}

function deriveChapterFromFilename(fileName: string): { readonly chapterNumber: number | null; readonly title: string } {
  const stem = fileName.replace(SUPPORTED_EXT_RE, "").trim()
  const chMatch = FILENAME_CHAPTER_RE.exec(stem)
  if (chMatch?.[1]) {
    const num = parseChineseOrArabicNumber(chMatch[1])
    const title = cleanHeadingTitle(chMatch[2])
    return { chapterNumber: num, title }
  }
  const numPrefix = /^(\d+)[_.\-\s]+(.+)$/.exec(stem)
  if (numPrefix?.[2]) {
    return { chapterNumber: null, title: cleanHeadingTitle(numPrefix[2]) }
  }
  return { chapterNumber: null, title: stem }
}

function splitFileCollection(
  files: readonly InlineManuscriptFileInput[],
  splitRegex?: string,
): { readonly chapters: SplitChapter[]; readonly inferredTitle?: string } {
  const sorted = [...files].sort((a, b) => compareNaturalFilenames(a.name, b.name))
  const combined: SplitChapter[] = []
  const usedNumbers = new Set<number>()
  let nextSeq = 1
  let inferredTitle: string | undefined

  const allocateNumber = (preferred: number | null): number => {
    if (preferred !== null && preferred > 0 && !usedNumbers.has(preferred)) {
      usedNumbers.add(preferred)
      nextSeq = Math.max(nextSeq, preferred + 1)
      return preferred
    }
    while (usedNumbers.has(nextSeq)) nextSeq += 1
    const assigned = nextSeq
    usedNumbers.add(assigned)
    nextSeq += 1
    return assigned
  }

  for (const file of sorted) {
    const fromName = deriveChapterFromFilename(file.name)
    const split = splitManuscriptText(file.content, {
      splitRegex,
      fallbackTitle: fromName.title,
      sourceFile: file.name,
    })
    if (!inferredTitle && split.inferredTitle) {
      inferredTitle = split.inferredTitle
    }

    if (split.matchedRule === "single_fallback") {
      const single = split.chapters[0]
      if (!single) continue
      combined.push({
        chapterNumber: allocateNumber(fromName.chapterNumber),
        chapterTitle: fromName.title || single.chapterTitle,
        body: single.body,
        sourceFile: file.name,
      })
      continue
    }

    for (const ch of split.chapters) {
      combined.push({
        chapterNumber: allocateNumber(ch.chapterNumber),
        chapterTitle: ch.chapterTitle || fromName.title,
        body: ch.body,
        sourceFile: file.name,
      })
    }
  }

  return { chapters: combined, ...(inferredTitle ? { inferredTitle } : {}) }
}

function splitOrderedSections(
  sections: readonly ParsedDocumentSection[],
  splitRegex: string | undefined,
  sourceLabel: string,
): { readonly chapters: SplitChapter[]; readonly inferredTitle?: string } {
  const combined: SplitChapter[] = []
  const usedNumbers = new Set<number>()
  let nextSeq = 1
  let inferredTitle: string | undefined

  const allocateNumber = (preferred: number | null): number => {
    if (preferred !== null && preferred > 0 && !usedNumbers.has(preferred)) {
      usedNumbers.add(preferred)
      nextSeq = Math.max(nextSeq, preferred + 1)
      return preferred
    }
    while (usedNumbers.has(nextSeq)) nextSeq += 1
    const assigned = nextSeq
    usedNumbers.add(assigned)
    nextSeq += 1
    return assigned
  }

  for (const section of sections) {
    const split = splitManuscriptText(section.markdown, {
      splitRegex,
      fallbackTitle: section.title,
      sourceFile: sourceLabel,
    })
    if (!inferredTitle && split.inferredTitle) {
      inferredTitle = split.inferredTitle
    }

    if (split.matchedRule === "single_fallback") {
      const single = split.chapters[0]
      if (!single) continue
      const parsedTitleLine = parseChineseChapterLine(section.title)
      combined.push({
        chapterNumber: allocateNumber(parsedTitleLine?.chapterNumber ?? null),
        chapterTitle: parsedTitleLine?.chapterTitle || section.title || single.chapterTitle,
        body: single.body,
        sourceFile: sourceLabel,
      })
      continue
    }

    for (const ch of split.chapters) {
      const preferredNum = split.matchedRule === "markdown_heading" ? null : ch.chapterNumber
      combined.push({
        chapterNumber: allocateNumber(preferredNum),
        chapterTitle: ch.chapterTitle || section.title,
        body: ch.body,
        sourceFile: sourceLabel,
      })
    }
  }

  return { chapters: combined, ...(inferredTitle ? { inferredTitle } : {}) }
}

function loadBinaryOrTextManuscriptBytes(options: {
  readonly bytes: Uint8Array
  readonly filename: string
  readonly sourceLabel: string
  readonly splitRegex?: string
  readonly encoding?: ManuscriptEncodingOption
}): {
  readonly chapters: readonly SplitChapter[]
  readonly defaultTitle: string
  readonly detectedEncoding: ManuscriptDetectedEncoding
  readonly detectedFormat: ManuscriptDetectedFormat
} {
  const stem = options.filename.replace(SUPPORTED_EXT_RE, "").trim()
  const format = detectManuscriptFormat(options.filename, options.bytes)

  if (format === "epub") {
    const parsed = parseEpubManuscript(options.bytes, { encoding: options.encoding })
    const split = splitOrderedSections(parsed.sections, options.splitRegex, options.sourceLabel)
    return {
      chapters: split.chapters,
      defaultTitle: parsed.title || split.inferredTitle || stem || "导入手稿",
      detectedEncoding: parsed.encoding,
      detectedFormat: "epub",
    }
  }

  if (format === "docx") {
    const parsed = parseDocxManuscript(options.bytes)
    const split = splitManuscriptText(parsed.markdown, {
      splitRegex: options.splitRegex,
      fallbackTitle: stem || "第1章",
      sourceFile: options.sourceLabel,
    })
    return {
      chapters: split.chapters,
      defaultTitle: parsed.title || split.inferredTitle || stem || "导入手稿",
      detectedEncoding: parsed.encoding,
      detectedFormat: "docx",
    }
  }

  const decoded = decodeManuscriptBytes(options.bytes, options.encoding ?? "auto")
  const split = splitManuscriptText(decoded.text, {
    splitRegex: options.splitRegex,
    fallbackTitle: stem || "第1章",
    sourceFile: options.sourceLabel,
  })
  return {
    chapters: split.chapters,
    defaultTitle: split.inferredTitle || stem || "导入手稿",
    detectedEncoding: decoded.encoding,
    detectedFormat: format,
  }
}

export function loadAndSplitManuscriptSource(options: {
  readonly sourcePath?: string
  readonly manuscriptContent?: string
  readonly manuscriptBase64?: string
  readonly manuscriptFilename?: string
  readonly manuscriptFiles?: readonly InlineManuscriptFileInput[]
  readonly splitRegex?: string
  readonly encoding?: ManuscriptEncodingOption
}): {
  readonly sourceKind: "file" | "directory" | "inline"
  readonly sourceFiles: readonly string[]
  readonly defaultTitle: string
  readonly chapters: readonly SplitChapter[]
  readonly detectedEncoding: ManuscriptDetectedEncoding
  readonly detectedFormat: ManuscriptDetectedFormat
} {
  if (options.splitRegex !== undefined) {
    compileSplitRegex(options.splitRegex)
  }

  if (options.manuscriptBase64 !== undefined) {
    const filename = options.manuscriptFilename?.trim() || "upload.txt"
    const bytes = new Uint8Array(Buffer.from(options.manuscriptBase64, "base64"))
    const loaded = loadBinaryOrTextManuscriptBytes({
      bytes,
      filename,
      sourceLabel: filename,
      splitRegex: options.splitRegex,
      encoding: options.encoding,
    })
    return {
      sourceKind: "inline",
      sourceFiles: [filename],
      defaultTitle: loaded.defaultTitle,
      chapters: loaded.chapters,
      detectedEncoding: loaded.detectedEncoding,
      detectedFormat: loaded.detectedFormat,
    }
  }

  if (options.manuscriptFiles && options.manuscriptFiles.length > 0) {
    const sorted = [...options.manuscriptFiles].sort((a, b) => compareNaturalFilenames(a.name, b.name))
    const res = splitFileCollection(sorted, options.splitRegex)
    return {
      sourceKind: "inline",
      sourceFiles: sorted.map((f) => f.name),
      defaultTitle: res.inferredTitle || "导入手稿",
      chapters: res.chapters,
      detectedEncoding: "utf-8",
      detectedFormat: "inline",
    }
  }

  if (options.manuscriptContent !== undefined) {
    const res = splitManuscriptText(options.manuscriptContent, { splitRegex: options.splitRegex })
    return {
      sourceKind: "inline",
      sourceFiles: ["inline.md"],
      defaultTitle: res.inferredTitle || "导入手稿",
      chapters: res.chapters,
      detectedEncoding: "utf-8",
      detectedFormat: "inline",
    }
  }

  if (!options.sourcePath) {
    throw new Error(
      "importManuscript requires `sourcePath`, `manuscriptContent`, `manuscriptBase64`, or `manuscriptFiles`",
    )
  }

  const absSource = path.resolve(options.sourcePath)
  if (!fs.existsSync(absSource)) {
    throw new Error(`Manuscript source not found: ${absSource}`)
  }

  const stat = fs.statSync(absSource)
  if (stat.isFile()) {
    const bytes = new Uint8Array(fs.readFileSync(absSource))
    const loaded = loadBinaryOrTextManuscriptBytes({
      bytes,
      filename: path.basename(absSource),
      sourceLabel: absSource,
      splitRegex: options.splitRegex,
      encoding: options.encoding,
    })
    return {
      sourceKind: "file",
      sourceFiles: [absSource],
      defaultTitle: loaded.defaultTitle,
      chapters: loaded.chapters,
      detectedEncoding: loaded.detectedEncoding,
      detectedFormat: loaded.detectedFormat,
    }
  }

  if (stat.isDirectory()) {
    const entries = fs
      .readdirSync(absSource, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && SUPPORTED_EXT_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort(compareNaturalFilenames)

    if (entries.length === 0) {
      throw new Error(`No supported manuscript files (.txt, .md, .epub, .docx) found in directory: ${absSource}`)
    }

    const combined: SplitChapter[] = []
    const usedNumbers = new Set<number>()
    let nextSeq = 1
    let inferredTitle: string | undefined
    let detectedEncoding: ManuscriptDetectedEncoding = "utf-8"

    const allocateNumber = (preferred: number | null): number => {
      if (preferred !== null && preferred > 0 && !usedNumbers.has(preferred)) {
        usedNumbers.add(preferred)
        nextSeq = Math.max(nextSeq, preferred + 1)
        return preferred
      }
      while (usedNumbers.has(nextSeq)) nextSeq += 1
      const assigned = nextSeq
      usedNumbers.add(assigned)
      nextSeq += 1
      return assigned
    }

    for (const name of entries) {
      const absFile = path.join(absSource, name)
      const bytes = new Uint8Array(fs.readFileSync(absFile))
      const format = detectManuscriptFormat(name, bytes)
      const fromName = deriveChapterFromFilename(name)

      if (format === "epub" || format === "docx") {
        const loaded = loadBinaryOrTextManuscriptBytes({
          bytes,
          filename: name,
          sourceLabel: name,
          splitRegex: options.splitRegex,
          encoding: options.encoding,
        })
        if (loaded.detectedEncoding !== "utf-8" && detectedEncoding === "utf-8") {
          detectedEncoding = loaded.detectedEncoding
        }
        if (!inferredTitle && loaded.defaultTitle) {
          inferredTitle = loaded.defaultTitle
        }
        for (const ch of loaded.chapters) {
          combined.push({
            chapterNumber: allocateNumber(ch.chapterNumber),
            chapterTitle: ch.chapterTitle || fromName.title,
            body: ch.body,
            sourceFile: name,
          })
        }
        continue
      }

      const decoded = decodeManuscriptBytes(bytes, options.encoding ?? "auto")
      if (decoded.encoding !== "utf-8" && detectedEncoding === "utf-8") {
        detectedEncoding = decoded.encoding
      }
      const split = splitManuscriptText(decoded.text, {
        splitRegex: options.splitRegex,
        fallbackTitle: fromName.title,
        sourceFile: name,
      })
      if (!inferredTitle && split.inferredTitle) {
        inferredTitle = split.inferredTitle
      }

      if (split.matchedRule === "single_fallback") {
        const single = split.chapters[0]
        if (!single) continue
        combined.push({
          chapterNumber: allocateNumber(fromName.chapterNumber),
          chapterTitle: fromName.title || single.chapterTitle,
          body: single.body,
          sourceFile: name,
        })
        continue
      }

      for (const ch of split.chapters) {
        combined.push({
          chapterNumber: allocateNumber(ch.chapterNumber),
          chapterTitle: ch.chapterTitle || fromName.title,
          body: ch.body,
          sourceFile: name,
        })
      }
    }

    return {
      sourceKind: "directory",
      sourceFiles: entries.map((name) => path.join(absSource, name)),
      defaultTitle: path.basename(absSource) || inferredTitle || "导入手稿",
      chapters: combined,
      detectedEncoding,
      detectedFormat: "directory",
    }
  }

  throw new Error(`Manuscript source must be a file or directory: ${absSource}`)
}

export function hashChapterProseBody(raw: string): string {
  const normalized = normalizeTextInput(raw).trim()
  const withoutHeading = normalized
    .replace(/^#{1,3}\s*第\s*(?:[0-9]+|[零〇一二两三四五六七八九十百千万]+)\s*章[^\n]*(?:\n+|$)/, "")
    .trim()
  return createHash("sha256").update(withoutHeading).digest("hex")
}

export function scanExistingWorkspaceChapters(targetDir: string): {
  readonly chapters: readonly ExistingWorkspaceChapter[]
  readonly byNumber: ReadonlyMap<number, ExistingWorkspaceChapter>
  readonly maxChapterNumber: number
} {
  const bodyDir = path.join(targetDir, "正文")
  const byNumber = new Map<number, ExistingWorkspaceChapter>()
  const chapters: ExistingWorkspaceChapter[] = []
  let maxChapterNumber = 0

  if (!fs.existsSync(bodyDir)) {
    return { chapters, byNumber, maxChapterNumber }
  }

  const entries = fs
    .readdirSync(bodyDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && entry.name.toLowerCase().endsWith(".md"))
    .map((entry) => entry.name)
    .sort(compareNaturalFilenames)

  for (const name of entries) {
    const match = EXISTING_CHAPTER_FILE_RE.exec(name)
    if (!match?.[1]) continue
    const chapterNumber = parseChineseOrArabicNumber(match[1])
    if (chapterNumber === null || byNumber.has(chapterNumber)) continue

    const filePath = path.join(bodyDir, name)
    const content = fs.readFileSync(filePath, "utf-8")
    const entry: ExistingWorkspaceChapter = {
      chapterNumber,
      chapterTitle: cleanHeadingTitle(match[2]),
      filePath,
      relativePath: path.relative(targetDir, filePath).split(path.sep).join("/"),
      contentHash: hashChapterProseBody(content),
    }
    byNumber.set(chapterNumber, entry)
    chapters.push(entry)
    if (chapterNumber > maxChapterNumber) {
      maxChapterNumber = chapterNumber
    }
  }

  return { chapters, byNumber, maxChapterNumber }
}

function truncateChapterForPrompt(body: string): string {
  if (body.length <= SINGLE_CHAPTER_EXCERPT_LIMIT) return body
  const head = body.slice(0, 5_500)
  const tail = body.slice(-2_000)
  return `${head}\n\n[... 中段节略 ${body.length - 7_500} 字 ...]\n\n${tail}`
}

function chunkChaptersForExtraction(chapters: readonly SplitChapter[]): SplitChapter[][] {
  const batches: SplitChapter[][] = []
  let current: SplitChapter[] = []
  let currentChars = 0

  for (const ch of chapters) {
    const excerptLen = Math.min(ch.body.length, SINGLE_CHAPTER_EXCERPT_LIMIT)
    if (
      current.length > 0 &&
      (current.length >= BATCH_MAX_CHAPTERS || currentChars + excerptLen > BATCH_MAX_CHARS)
    ) {
      batches.push(current)
      current = []
      currentChars = 0
    }
    current.push(ch)
    currentChars += excerptLen
  }
  if (current.length > 0) batches.push(current)
  return batches
}

export function buildChapterExtractorSystemPrompt(loader?: TemplateLoader): string {
  const effectiveLoader = loader ?? new TemplateLoader()
  let agentTemplate = ""
  try {
    agentTemplate = effectiveLoader.loadSubagentTemplate("chapter-extractor").content.slice(0, 4_000)
  } catch {
    // Fallback below if template files are absent in isolated fixture
  }
  return [
    "You are OpenTrope's `chapter-extractor` reverse-engineering subagent running on the `logistics` model slot.",
    "Extract factual character profiles, world-building lorebook entries, per-chapter outlines, and an initial variable tree strictly grounded in the provided manuscript text.",
    "Return ONLY a valid JSON object matching the requested schema without commentary.",
    agentTemplate ? `\n--- Reference chapter-extractor guidelines ---\n${agentTemplate}` : "",
  ]
    .filter(Boolean)
    .join("\n")
}

export function buildChapterExtractorPrompt(input: {
  readonly bookTitle: string
  readonly protagonistName?: string
  readonly batchIndex: number
  readonly totalBatches: number
  readonly chapters: readonly SplitChapter[]
  readonly existingCharacterNames?: readonly string[]
  readonly existingLorebookKeys?: readonly string[]
}): string {
  const chapterSections = input.chapters
    .map((ch) => {
      const heading = ch.chapterTitle ? `第${ch.chapterNumber}章 ${ch.chapterTitle}` : `第${ch.chapterNumber}章`
      return `=== ${heading} ===\n${truncateChapterForPrompt(ch.body)}`
    })
    .join("\n\n")

  const existingCharactersHint =
    input.existingCharacterNames && input.existingCharacterNames.length > 0
      ? `【增量导入提示 — 工作区已有角色（请勿重复输出已有角色，仅补充新登场角色）】：${input.existingCharacterNames.slice(0, 40).join("、")}`
      : ""

  const existingLoreHint =
    input.existingLorebookKeys && input.existingLorebookKeys.length > 0
      ? `【增量导入提示 — 工作区已有世界书词条/关键词（请勿重复已有设定，仅补充新增设定）】：${input.existingLorebookKeys.slice(0, 50).join("、")}`
      : ""

  return [
    `请作为 chapter-extractor 逆向解析小说《${input.bookTitle}》的第 ${input.batchIndex + 1}/${input.totalBatches} 批次章节。`,
    input.protagonistName ? `指定主角姓名：${input.protagonistName}（请在角色卡与初始变量中明确标记为主角）。` : "",
    existingCharactersHint,
    existingLoreHint,
    "严格基于原文提取以下结构化 JSON（不要捏造原文未出现的剧情）：",
    "```json",
    "{",
    '  "genre": "题材流派（如 悬疑权谋/仙侠/都市）",',
    '  "premise": "一句话核心故事核",',
    '  "worldOverview": "世界观与背景概览",',
    '  "characters": [',
    '    { "name": "角色名", "aliases": ["别名"], "roleSlot": "主角/女主/反派/配角", "isProtagonist": false, "description": "外貌身份背景", "personality": "性格特征", "speechStyle": "说话风格", "openingGreeting": "开场白示例", "exampleDialogue": "经典对白" }',
    "  ],",
    '  "worldEntries": [',
    '    { "title": "设定词条名", "category": "faction|rule|location|system|event|style", "keys": ["触发词1", "触发词2"], "content": "设定详情", "constant": false }',
    "  ],",
    '  "chapterOutlines": [',
    '    { "chapterNumber": 1, "chapterTitle": "章名", "summary": "本章核心事件摘要", "keyEvents": ["事件1", "事件2"], "characters": ["出场人物"] }',
    "  ],",
    '  "initialVariables": {',
    '    "storyTime": "故事时间",',
    '    "scene": "当前场景",',
    '    "writingStyle": "文风基调",',
    '    "characters": { "角色名": { "identity": "身份", "location": "当前位置", "goal": "当前目标", "state": "当前状态", "resources": ["道具/资源"] } },',
    '    "foreshadowing": [{ "id": "fs_1", "summary": "未回收伏笔", "plantedChapter": 1 }],',
    '    "longTermConstraints": ["长期规则约束"],',
    '    "nextChapterCommitments": ["下章待兑现承诺"]',
    "  }",
    "}",
    "```",
    "",
    chapterSections,
  ]
    .filter(Boolean)
    .join("\n")
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim())
}

const VALID_WORLD_CATEGORIES = new Set(["faction", "rule", "location", "system", "event", "style"])

export function parseManuscriptExtractionJson(raw: string): ManuscriptExtractionPayload {
  const trimmed = raw.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = fenced ? fenced[1].trim() : trimmed
  const objMatch = /\{[\s\S]*\}/.exec(candidate)
  if (!objMatch) {
    throw new Error("chapter-extractor response did not contain a JSON object")
  }

  const parsed: unknown = JSON.parse(objMatch[0])
  if (!isPlainRecord(parsed)) {
    throw new Error("chapter-extractor response root must be a JSON object")
  }

  const characters: ExtractedCharacterProfile[] = []
  if (Array.isArray(parsed.characters)) {
    for (const item of parsed.characters) {
      if (!isPlainRecord(item)) continue
      const name = asString(item.name)
      if (!name) continue
      characters.push({
        name,
        aliases: asStringArray(item.aliases),
        roleSlot: asString(item.roleSlot),
        isProtagonist: item.isProtagonist === true,
        description: asString(item.description) ?? `${name}（从手稿逆向提取的角色）`,
        personality: asString(item.personality),
        speechStyle: asString(item.speechStyle),
        openingGreeting: asString(item.openingGreeting),
        exampleDialogue: asString(item.exampleDialogue),
      })
    }
  }

  const worldEntries: ExtractedWorldEntry[] = []
  if (Array.isArray(parsed.worldEntries)) {
    for (const item of parsed.worldEntries) {
      if (!isPlainRecord(item)) continue
      const title = asString(item.title)
      const content = asString(item.content)
      if (!title || !content) continue
      const rawCat = asString(item.category)
      const category =
        rawCat && VALID_WORLD_CATEGORIES.has(rawCat)
          ? (rawCat as ExtractedWorldEntry["category"])
          : "rule"
      worldEntries.push({
        title,
        category,
        keys: asStringArray(item.keys),
        content,
        constant: item.constant === true,
      })
    }
  }

  const chapterOutlines: ExtractedChapterOutline[] = []
  if (Array.isArray(parsed.chapterOutlines)) {
    for (const item of parsed.chapterOutlines) {
      if (!isPlainRecord(item)) continue
      const rawNum = item.chapterNumber
      const chapterNumber =
        typeof rawNum === "number" && Number.isInteger(rawNum) && rawNum > 0
          ? rawNum
          : typeof rawNum === "string"
            ? (parseChineseOrArabicNumber(rawNum) ?? 0)
            : 0
      const summary = asString(item.summary)
      if (chapterNumber <= 0 || !summary) continue
      chapterOutlines.push({
        chapterNumber,
        chapterTitle: asString(item.chapterTitle),
        summary,
        keyEvents: asStringArray(item.keyEvents),
        characters: asStringArray(item.characters),
      })
    }
  }

  let initialVariables: ExtractedInitialVariablesInput | undefined
  if (isPlainRecord(parsed.initialVariables)) {
    const iv = parsed.initialVariables
    const charsMap: Record<
      string,
      {
        readonly identity?: string
        readonly location?: string
        readonly goal?: string
        readonly state?: string
        readonly resources?: readonly string[]
      }
    > = {}
    if (isPlainRecord(iv.characters)) {
      for (const [charName, rawChar] of Object.entries(iv.characters)) {
        if (!charName.trim() || !isPlainRecord(rawChar)) continue
        charsMap[charName.trim()] = {
          identity: asString(rawChar.identity),
          location: asString(rawChar.location),
          goal: asString(rawChar.goal),
          state: asString(rawChar.state),
          resources: asStringArray(rawChar.resources),
        }
      }
    }

    const foreshadowing: Array<{
      readonly id?: string
      readonly summary: string
      readonly plantedChapter?: number
      readonly plannedChapter?: number | null
    }> = []
    if (Array.isArray(iv.foreshadowing)) {
      for (const item of iv.foreshadowing) {
        if (!isPlainRecord(item)) continue
        const summary = asString(item.summary)
        if (!summary) continue
        foreshadowing.push({
          id: asString(item.id),
          summary,
          ...(typeof item.plantedChapter === "number" ? { plantedChapter: item.plantedChapter } : {}),
          ...(typeof item.plannedChapter === "number" ? { plannedChapter: item.plannedChapter } : {}),
        })
      }
    }

    initialVariables = {
      storyTime: asString(iv.storyTime),
      scene: asString(iv.scene),
      writingStyle: asString(iv.writingStyle),
      ...(Object.keys(charsMap).length > 0 ? { characters: charsMap } : {}),
      ...(foreshadowing.length > 0 ? { foreshadowing } : {}),
      longTermConstraints: asStringArray(iv.longTermConstraints),
      nextChapterCommitments: asStringArray(iv.nextChapterCommitments),
      ...(isPlainRecord(iv.extra) ? { extra: iv.extra } : {}),
    }
  }

  return {
    genre: asString(parsed.genre),
    premise: asString(parsed.premise),
    worldOverview: asString(parsed.worldOverview),
    characters,
    worldEntries,
    chapterOutlines,
    initialVariables,
  }
}

function mergeExtractionBatches(batches: readonly ManuscriptExtractionPayload[]): ManuscriptExtractionPayload {
  let genre: string | undefined
  let premise: string | undefined
  let worldOverview: string | undefined

  const charByName = new Map<string, ExtractedCharacterProfile>()
  const worldByTitle = new Map<string, ExtractedWorldEntry>()
  const outlineByChapter = new Map<number, ExtractedChapterOutline>()

  let storyTime: string | undefined
  let scene: string | undefined
  let writingStyle: string | undefined
  const mergedVarChars: Record<
    string,
    {
      readonly identity?: string
      readonly location?: string
      readonly goal?: string
      readonly state?: string
      readonly resources?: readonly string[]
    }
  > = {}
  const mergedForeshadowing: Array<{
    readonly id?: string
    readonly summary: string
    readonly plantedChapter?: number
    readonly plannedChapter?: number | null
  }> = []
  const seenForeshadowing = new Set<string>()
  const constraints = new Set<string>()
  const commitments = new Set<string>()
  const extra: Record<string, unknown> = {}

  for (const batch of batches) {
    if (!genre && batch.genre) genre = batch.genre
    if (!premise && batch.premise) premise = batch.premise
    if (!worldOverview && batch.worldOverview) worldOverview = batch.worldOverview

    for (const ch of batch.characters) {
      const existing = charByName.get(ch.name)
      if (!existing) {
        charByName.set(ch.name, ch)
        continue
      }
      charByName.set(ch.name, {
        ...existing,
        aliases: [...new Set([...(existing.aliases ?? []), ...(ch.aliases ?? [])])],
        isProtagonist: existing.isProtagonist || ch.isProtagonist,
        description: ch.description.length > existing.description.length ? ch.description : existing.description,
        personality: existing.personality ?? ch.personality,
        speechStyle: existing.speechStyle ?? ch.speechStyle,
        openingGreeting: existing.openingGreeting ?? ch.openingGreeting,
        exampleDialogue: existing.exampleDialogue ?? ch.exampleDialogue,
      })
    }

    for (const entry of batch.worldEntries) {
      const existing = worldByTitle.get(entry.title)
      if (!existing) {
        worldByTitle.set(entry.title, entry)
        continue
      }
      worldByTitle.set(entry.title, {
        ...existing,
        keys: [...new Set([...(existing.keys ?? []), ...(entry.keys ?? [])])],
        content: entry.content.length > existing.content.length ? entry.content : existing.content,
      })
    }

    for (const outline of batch.chapterOutlines) {
      if (!outlineByChapter.has(outline.chapterNumber)) {
        outlineByChapter.set(outline.chapterNumber, outline)
      }
    }

    const iv = batch.initialVariables
    if (iv) {
      if (iv.storyTime) storyTime = iv.storyTime
      if (iv.scene) scene = iv.scene
      if (!writingStyle && iv.writingStyle) writingStyle = iv.writingStyle
      if (iv.characters) {
        for (const [k, v] of Object.entries(iv.characters)) {
          mergedVarChars[k] = {
            ...(mergedVarChars[k] ?? {}),
            ...v,
          }
        }
      }
      for (const fsItem of iv.foreshadowing ?? []) {
        if (!seenForeshadowing.has(fsItem.summary)) {
          seenForeshadowing.add(fsItem.summary)
          mergedForeshadowing.push(fsItem)
        }
      }
      for (const c of iv.longTermConstraints ?? []) constraints.add(c)
      for (const c of iv.nextChapterCommitments ?? []) commitments.add(c)
      if (iv.extra) Object.assign(extra, iv.extra)
    }
  }

  return {
    genre,
    premise,
    worldOverview,
    characters: [...charByName.values()],
    worldEntries: [...worldByTitle.values()],
    chapterOutlines: [...outlineByChapter.values()].sort((a, b) => a.chapterNumber - b.chapterNumber),
    initialVariables: {
      storyTime,
      scene,
      writingStyle,
      ...(Object.keys(mergedVarChars).length > 0 ? { characters: mergedVarChars } : {}),
      ...(mergedForeshadowing.length > 0 ? { foreshadowing: mergedForeshadowing } : {}),
      longTermConstraints: [...constraints],
      nextChapterCommitments: [...commitments],
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
    },
  }
}

function buildCharacterCardV3(
  profile: ExtractedCharacterProfile,
  bookTitle: string,
  genre: string,
  premise: string,
): CharacterCardV3 {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: profile.name,
      description: profile.description,
      personality: profile.personality ?? "",
      scenario: premise || `《${bookTitle}》剧情背景`,
      first_mes: profile.openingGreeting ?? "",
      mes_example: profile.exampleDialogue ?? "",
      creator_notes: `由 OpenTrope import-manuscript (chapter-extractor) 从《${bookTitle}》手稿逆向提取`,
      system_prompt: "",
      post_history_instructions: "",
      alternate_greetings: [],
      tags: [genre, profile.roleSlot ?? (profile.isProtagonist ? "protagonist" : "character"), "manuscript-import"].filter(
        Boolean,
      ),
      creator: "OpenTrope Manuscript Importer",
      character_version: "1.0",
      extensions: {
        opentrope: {
          pacingRole: profile.isProtagonist ? "protagonist" : profile.roleSlot ?? "character",
          sourceCardKind: "single_character",
          sourceBook: bookTitle,
        },
      },
    },
  }
}

interface ExistingWorkspaceAssets {
  readonly characterNames: readonly string[]
  readonly characterNamesLower: ReadonlySet<string>
  readonly lorebookKeys: readonly string[]
  readonly lorebookFingerprints: ReadonlySet<string>
  readonly primaryLorebookPath?: string
}

function collectExistingWorkspaceAssets(targetDir: string): ExistingWorkspaceAssets {
  const characterNames: string[] = []
  const characterNamesLower = new Set<string>()
  const lorebookKeysSet = new Set<string>()
  const lorebookFingerprints = new Set<string>()
  let primaryLorebookPath: string | undefined

  const charDir = path.join(targetDir, "设定", "角色")
  if (fs.existsSync(charDir)) {
    const entries = fs
      .readdirSync(charDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".card.json"))
      .map((entry) => entry.name)
      .sort()

    for (const fileName of entries) {
      const stem = fileName.replace(/\.card\.json$/i, "").trim()
      if (stem) characterNamesLower.add(stem.toLowerCase())
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(charDir, fileName), "utf-8")) as {
          data?: { name?: unknown }
        }
        const cardName = typeof parsed?.data?.name === "string" ? parsed.data.name.trim() : stem
        if (cardName) {
          characterNames.push(cardName)
          characterNamesLower.add(cardName.toLowerCase())
        }
      } catch {
        if (stem) characterNames.push(stem)
      }
    }
  }

  const worldDir = path.join(targetDir, "设定", "世界观")
  if (fs.existsSync(worldDir)) {
    const entries = fs
      .readdirSync(worldDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".lorebook.json"))
      .map((entry) => entry.name)
      .sort()

    for (const fileName of entries) {
      const absPath = path.join(worldDir, fileName)
      if (!primaryLorebookPath) primaryLorebookPath = absPath
      try {
        const book = JSON.parse(fs.readFileSync(absPath, "utf-8")) as CharacterBook
        for (const item of book.entries ?? []) {
          lorebookFingerprints.add(computeEntryFingerprint(item))
          const label = item.name?.trim() || item.comment?.trim()
          if (label) lorebookKeysSet.add(label)
          for (const key of item.keys ?? []) {
            if (key.trim()) lorebookKeysSet.add(key.trim())
          }
        }
      } catch {
        // Ignore malformed existing lorebook JSON
      }
    }
  }

  return {
    characterNames,
    characterNamesLower,
    lorebookKeys: [...lorebookKeysSet],
    lorebookFingerprints,
    ...(primaryLorebookPath ? { primaryLorebookPath } : {}),
  }
}

function writeProjectedPlanSkipExisting(targetDir: string, plan: ProjectedWorkspacePlan): string[] {
  const entries = [
    plan.cardFile,
    ...(plan.lorebookFile ? [plan.lorebookFile] : []),
    plan.personaCardFile,
    ...plan.markdownViews,
  ]
  const written: string[] = []
  for (const file of entries) {
    const absPath = path.join(targetDir, file.relativePath)
    if (fs.existsSync(absPath)) continue
    fs.mkdirSync(path.dirname(absPath), { recursive: true })
    fs.writeFileSync(absPath, file.content, "utf-8")
    written.push(absPath)
  }
  return written
}

function buildLorebookFromExtraction(
  extraction: ManuscriptExtractionPayload,
  bookTitle: string,
  skipCharacterNamesLower?: ReadonlySet<string>,
): CharacterBook {
  const entries: CharacterBookEntry[] = []
  let nextId = 1

  for (let i = 0; i < extraction.worldEntries.length; i += 1) {
    const item = extraction.worldEntries[i]
    const category = item.category ?? "rule"
    const categoryPrefix =
      category === "faction"
        ? "势力设定"
        : category === "style"
          ? "文风指南"
          : category === "event"
            ? "关键事件"
            : "世界观设定"
    const keys = item.keys && item.keys.length > 0 ? [...item.keys] : [item.title]

    entries.push({
      id: nextId,
      keys,
      secondary_keys: [],
      comment: `${categoryPrefix}：${item.title}`,
      name: item.title,
      content: item.content,
      constant: item.constant ?? category === "rule",
      selective: false,
      insertion_order: 100 + i * 10,
      enabled: true,
      position: category === "style" ? "after_char" : "before_char",
      extensions: {
        opentrope_category: category,
      },
    })
    nextId += 1
  }

  for (let i = 0; i < extraction.characters.length; i += 1) {
    const ch = extraction.characters[i]
    if (skipCharacterNamesLower?.has(ch.name.trim().toLowerCase())) continue
    const keys = [ch.name, ...(ch.aliases ?? [])].filter(Boolean)
    entries.push({
      id: nextId,
      keys,
      secondary_keys: [],
      comment: `人物档案：${ch.name}`,
      name: ch.name,
      content: [
        `姓名：${ch.name}`,
        ch.roleSlot ? `身份：${ch.roleSlot}` : "",
        `简介：${ch.description}`,
        ch.personality ? `性格：${ch.personality}` : "",
        ch.speechStyle ? `台词风格：${ch.speechStyle}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      constant: false,
      selective: false,
      insertion_order: 200 + i * 10,
      enabled: true,
      position: "after_char",
      extensions: {
        opentrope_category: "character",
      },
    })
    nextId += 1
  }

  return {
    name: `${bookTitle} 世界书`,
    description: `由 OpenTrope import-manuscript 从《${bookTitle}》手稿逆向生成的世界书`,
    scan_depth: 6,
    token_budget: 2048,
    recursive_scanning: true,
    entries,
  }
}

async function projectExtractedAssetsToWorkspace(
  targetDir: string,
  bookTitle: string,
  extraction: ManuscriptExtractionPayload,
  protagonistOverride?: string,
  incrementalAssets?: ExistingWorkspaceAssets,
): Promise<{ readonly cardFiles: string[]; readonly lorebookFiles: string[] }> {
  const genre = extraction.genre ?? "通用"
  const premise = extraction.premise ?? ""
  const isIncremental = incrementalAssets !== undefined

  const protagonistEntry = protagonistOverride
    ? extraction.characters.find((c) => c.name === protagonistOverride)
    : extraction.characters.find((c) => c.isProtagonist) ?? extraction.characters[0]

  const protagonistName = protagonistOverride?.trim() || protagonistEntry?.name || "主角"
  const protagonistDescription = protagonistEntry?.description ?? ""

  const writtenSet = new Set<string>()
  const cardFiles: string[] = []
  const lorebookFiles: string[] = []

  // 1. Project every extracted character card (in incremental mode, NEVER overwrite existing cards!)
  for (const profile of extraction.characters) {
    if (isIncremental && incrementalAssets.characterNamesLower.has(profile.name.trim().toLowerCase())) {
      continue
    }

    const isProt = profile.name === protagonistName || profile.isProtagonist === true
    const card = buildCharacterCardV3(
      { ...profile, isProtagonist: isProt },
      bookTitle,
      genre,
      premise,
    )
    const plan = projectCardToWorkspace(card, {
      protagonistName,
      protagonistDescription,
    })

    if (isIncremental && fs.existsSync(path.join(targetDir, plan.cardFile.relativePath))) {
      continue
    }

    const written = isIncremental
      ? writeProjectedPlanSkipExisting(targetDir, plan)
      : await writeProjectedWorkspace(targetDir, plan)

    for (const filePath of written) {
      if (writtenSet.has(filePath)) continue
      writtenSet.add(filePath)
      if (filePath.endsWith(".card.json")) cardFiles.push(filePath)
      if (filePath.endsWith(".lorebook.json")) lorebookFiles.push(filePath)
    }
  }

  // 2. Project or fingerprint-deduplicate & merge Lorebook entries
  const rawLorebook = buildLorebookFromExtraction(
    extraction,
    bookTitle,
    incrementalAssets?.characterNamesLower,
  )

  const seenFingerprints = new Set<string>(incrementalAssets?.lorebookFingerprints ?? [])
  const dedupedEntries: CharacterBookEntry[] = []
  for (const entry of rawLorebook.entries) {
    const fp = computeEntryFingerprint(entry)
    if (seenFingerprints.has(fp)) continue
    seenFingerprints.add(fp)
    dedupedEntries.push(entry)
  }

  if (dedupedEntries.length > 0) {
    if (isIncremental && incrementalAssets.primaryLorebookPath && fs.existsSync(incrementalAssets.primaryLorebookPath)) {
      const existingBook = JSON.parse(
        fs.readFileSync(incrementalAssets.primaryLorebookPath, "utf-8"),
      ) as CharacterBook
      const existingEntries = Array.isArray(existingBook.entries) ? existingBook.entries : []
      let maxId = existingEntries.reduce((acc, item) => (typeof item.id === "number" && item.id > acc ? item.id : acc), 0)
      let maxOrder = existingEntries.reduce(
        (acc, item) => (typeof item.insertion_order === "number" && item.insertion_order > acc ? item.insertion_order : acc),
        100,
      )
      const appended = dedupedEntries.map((entry) => {
        maxId += 1
        maxOrder += 10
        return {
          ...entry,
          id: maxId,
          insertion_order: maxOrder,
        }
      })
      const mergedBook: CharacterBook = {
        ...existingBook,
        entries: [...existingEntries, ...appended],
      }
      fs.writeFileSync(incrementalAssets.primaryLorebookPath, `${JSON.stringify(mergedBook, null, 2)}\n`, "utf-8")
      if (!writtenSet.has(incrementalAssets.primaryLorebookPath)) {
        writtenSet.add(incrementalAssets.primaryLorebookPath)
        lorebookFiles.push(incrementalAssets.primaryLorebookPath)
      }
    } else {
      const lorebook: CharacterBook = {
        ...rawLorebook,
        entries: dedupedEntries,
      }
      const hostCard: CharacterCardV3 = {
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: `${bookTitle}（世界总控）`,
          description: extraction.worldOverview ?? premise ?? `《${bookTitle}》世界观总览`,
          personality: `题材基调：${genre}`,
          scenario: premise || `《${bookTitle}》手稿逆向导入世界观`,
          first_mes: "",
          mes_example: "",
          creator_notes: `由 OpenTrope import-manuscript (chapter-extractor) 从《${bookTitle}》自动构建`,
          system_prompt: "",
          post_history_instructions: "",
          alternate_greetings: [],
          tags: [genre, "world-ensemble-host", "manuscript-import"],
          creator: "OpenTrope Manuscript Importer",
          character_version: "1.0",
          character_book: lorebook,
          extensions: {
            opentrope: {
              sourceCardKind: "world_ensemble_host",
              sourceBook: bookTitle,
            },
          },
        },
      }

      const bookStem = sanitizeFileSegment(bookTitle) || "manuscript"
      const rawHostPlan = projectCardToWorkspace(hostCard, {
        bookStem,
        protagonistName,
        protagonistDescription,
      })
      // Always keep the book world-host card inside `设定/世界观/` so `设定/角色/` stays strictly character cards
      const hostPlan: ProjectedWorkspacePlan =
        rawHostPlan.classification.kind === "world_ensemble_host"
          ? rawHostPlan
          : {
              ...rawHostPlan,
              cardFile: {
                ...rawHostPlan.cardFile,
                relativePath: `设定/世界观/${bookStem}_世界总控.card.json`,
              },
            }

      const written = isIncremental
        ? writeProjectedPlanSkipExisting(targetDir, hostPlan)
        : await writeProjectedWorkspace(targetDir, hostPlan)
      for (const filePath of written) {
        if (writtenSet.has(filePath)) continue
        writtenSet.add(filePath)
        if (filePath.endsWith(".card.json")) cardFiles.push(filePath)
        if (filePath.endsWith(".lorebook.json")) lorebookFiles.push(filePath)
      }
    }
  }

  return { cardFiles, lorebookFiles }
}

function buildInitialVariableTree(
  extraction: ManuscriptExtractionPayload,
  chapters: readonly SplitChapter[],
  protagonistOverride?: string,
): VariableTree {
  const lastChapter = chapters[chapters.length - 1]
  const iv = extraction.initialVariables
  const protagonistName =
    protagonistOverride?.trim() ||
    extraction.characters.find((c) => c.isProtagonist)?.name ||
    extraction.characters[0]?.name ||
    "主角"

  const charactersRecord: Record<string, CharacterStateRecord> = {}

  for (const ch of extraction.characters) {
    charactersRecord[ch.name] = {
      identity: ch.roleSlot ?? (ch.name === protagonistName ? "主角" : "角色"),
      location: iv?.scene ?? "当前场景",
      goal: "推进主线",
      state: "正常",
      resources: [],
      relationships: {},
      knowledge: [],
    }
  }

  if (iv?.characters) {
    for (const [name, rec] of Object.entries(iv.characters)) {
      const prev = charactersRecord[name]
      charactersRecord[name] = {
        identity: rec.identity ?? prev?.identity ?? (name === protagonistName ? "主角" : "角色"),
        location: rec.location ?? prev?.location ?? iv.scene ?? "当前场景",
        goal: rec.goal ?? prev?.goal ?? "待定",
        state: rec.state ?? prev?.state ?? "正常",
        resources: rec.resources ? [...rec.resources] : (prev?.resources ?? []),
        relationships: prev?.relationships ?? {},
        knowledge: prev?.knowledge ?? [],
      }
    }
  }

  if (!charactersRecord[protagonistName]) {
    charactersRecord[protagonistName] = {
      identity: "主角",
      location: iv?.scene ?? "当前场景",
      goal: "待定",
      state: "正常",
      resources: [],
      relationships: {},
      knowledge: [],
    }
  }

  const foreshadowing: ForeshadowingItem[] = (iv?.foreshadowing ?? []).map((item, idx) => ({
    id: item.id ?? `fs_${idx + 1}`,
    summary: item.summary,
    planted_chapter: item.plantedChapter ?? chapters[0]?.chapterNumber ?? 1,
    planned_chapter: item.plannedChapter ?? null,
    status: "已埋",
  }))

  const schema = createDefaultNovelSchema({
    position: {
      volume: 1,
      chapter: lastChapter?.chapterNumber ?? 0,
      story_time: iv?.storyTime ?? "已导入进度",
      scene: iv?.scene ?? (lastChapter?.chapterTitle || "最新章节场景"),
    },
    characters: charactersRecord,
    foreshadowing,
    long_term_constraints: iv?.longTermConstraints ? [...iv.longTermConstraints] : [],
    next_chapter_commitments: iv?.nextChapterCommitments ? [...iv.nextChapterCommitments] : [],
    writing_style: iv?.writingStyle ?? extraction.genre ?? "",
  })

  const tree: VariableTree = { ...(schema as unknown as JsonObject) }
  if (iv?.extra) {
    for (const [k, v] of Object.entries(iv.extra)) {
      if (!(k in tree)) {
        tree[k] = v as JsonObject[string]
      }
    }
  }
  return tree
}

/**
 * Merges newly extracted variables additively into an existing variable tree without
 * overwriting existing user-edited characters, custom keys, or existing foreshadowing.
 */
function mergeIncrementalVariables(existingVars: VariableTree, incomingVars: VariableTree): VariableTree {
  const merged = structuredClone(existingVars)

  // Position: advance chapter watermark only if incoming chapter is higher; fill empty fields only
  if (isPlainRecord(incomingVars.position)) {
    if (!isPlainRecord(merged.position)) {
      merged.position = structuredClone(incomingVars.position) as JsonObject
    } else {
      const curPos = merged.position
      const incPos = incomingVars.position
      if (
        typeof incPos.chapter === "number" &&
        (typeof curPos.chapter !== "number" || incPos.chapter > curPos.chapter)
      ) {
        curPos.chapter = incPos.chapter
      }
      if (!asString(curPos.story_time) && asString(incPos.story_time)) {
        curPos.story_time = incPos.story_time
      }
      if (!asString(curPos.scene) && asString(incPos.scene)) {
        curPos.scene = incPos.scene
      }
    }
  }

  // Characters: add brand-new character entries only; NEVER overwrite existing character state
  if (isPlainRecord(incomingVars.characters)) {
    if (!isPlainRecord(merged.characters)) {
      merged.characters = structuredClone(incomingVars.characters) as JsonObject
    } else {
      for (const [charName, charRecord] of Object.entries(incomingVars.characters)) {
        if (!(charName in merged.characters)) {
          merged.characters[charName] = structuredClone(charRecord)
        }
      }
    }
  }

  // Foreshadowing: append only unseen items (by id or summary)
  if (Array.isArray(incomingVars.foreshadowing)) {
    const existingList = Array.isArray(merged.foreshadowing) ? merged.foreshadowing : []
    const seenIds = new Set<string>()
    const seenSummaries = new Set<string>()
    for (const item of existingList) {
      if (!isPlainRecord(item)) continue
      const id = asString(item.id)
      const summary = asString(item.summary)
      if (id) seenIds.add(id)
      if (summary) seenSummaries.add(summary)
    }
    const appended = [...existingList]
    for (const item of incomingVars.foreshadowing) {
      if (!isPlainRecord(item)) continue
      const id = asString(item.id)
      const summary = asString(item.summary)
      if ((id && seenIds.has(id)) || (summary && seenSummaries.has(summary))) continue
      if (id) seenIds.add(id)
      if (summary) seenSummaries.add(summary)
      appended.push(structuredClone(item))
    }
    merged.foreshadowing = appended
  }

  // Additive string-list fields
  for (const listKey of ["long_term_constraints", "next_chapter_commitments"] as const) {
    const incomingList = incomingVars[listKey]
    if (!Array.isArray(incomingList)) continue
    const existingList = Array.isArray(merged[listKey]) ? merged[listKey] : []
    const seen = new Set(existingList.filter((item): item is string => typeof item === "string"))
    const nextList = [...existingList]
    for (const item of incomingList) {
      if (typeof item === "string" && !seen.has(item)) {
        seen.add(item)
        nextList.push(item)
      }
    }
    merged[listKey] = nextList
  }

  if (!asString(merged.writing_style) && asString(incomingVars.writing_style)) {
    merged.writing_style = incomingVars.writing_style
  }

  // Top-level additive keys (never clobber existing keys)
  for (const [key, value] of Object.entries(incomingVars)) {
    if (!(key in merged)) {
      merged[key] = structuredClone(value)
    }
  }

  return merged
}

function writeOutlinesFromExtraction(
  targetDir: string,
  bookTitle: string,
  chapters: readonly SplitChapter[],
  extraction: ManuscriptExtractionPayload,
  incremental = false,
): { readonly outlinePath: string; readonly writtenOutlineFiles: string[]; readonly outlineMap: Map<number, ExtractedChapterOutline> } {
  const outlineDir = path.join(targetDir, "大纲")
  fs.mkdirSync(outlineDir, { recursive: true })

  const outlineMap = new Map<number, ExtractedChapterOutline>()
  for (const item of extraction.chapterOutlines) {
    outlineMap.set(item.chapterNumber, item)
  }

  const chapterOutlineSections: string[] = []
  const writtenOutlineFiles: string[] = []

  for (const ch of chapters) {
    const extracted = outlineMap.get(ch.chapterNumber)
    const displayTitle = extracted?.chapterTitle || ch.chapterTitle || `第${ch.chapterNumber}章`
    const summary =
      extracted?.summary ||
      `${ch.body.replace(/\s+/g, " ").trim().slice(0, 120)}${ch.body.length > 120 ? "…" : ""}`
    const keyEvents = extracted?.keyEvents ?? []
    const involvedChars = extracted?.characters ?? []

    chapterOutlineSections.push(`### 第${ch.chapterNumber}章 ${displayTitle}`)
    chapterOutlineSections.push("")
    chapterOutlineSections.push(summary)
    if (keyEvents.length > 0) {
      chapterOutlineSections.push("")
      for (const ev of keyEvents) {
        chapterOutlineSections.push(`- ${ev}`)
      }
    }
    if (involvedChars.length > 0) {
      chapterOutlineSections.push(`- 出场人物：${involvedChars.join("、")}`)
    }
    chapterOutlineSections.push("")

    const chapterOutlinePath = path.join(outlineDir, `细纲_第${padChapterNumber(ch.chapterNumber)}章.md`)
    const chapterOutlineMd = [
      `# 第${ch.chapterNumber}章细纲：${displayTitle}`,
      "",
      `- 核心概要：${summary}`,
      ...(involvedChars.length > 0 ? [`- 出场人物：${involvedChars.join("、")}`] : []),
      ...(keyEvents.length > 0 ? ["", "## 关键情节点", ...keyEvents.map((ev) => `- ${ev}`)] : []),
      "",
    ].join("\n")
    fs.writeFileSync(chapterOutlinePath, chapterOutlineMd, "utf-8")
    writtenOutlineFiles.push(chapterOutlinePath)
  }

  const outlinePath = path.join(outlineDir, "大纲.md")
  if (incremental && fs.existsSync(outlinePath)) {
    const existingMaster = fs.readFileSync(outlinePath, "utf-8").trimEnd()
    const appendedBlock = chapterOutlineSections.join("\n").trimEnd()
    const combined = appendedBlock ? `${existingMaster}\n\n${appendedBlock}\n` : `${existingMaster}\n`
    fs.writeFileSync(outlinePath, combined, "utf-8")
  } else {
    const masterLines: string[] = [`# 全书大纲：《${bookTitle}》`, ""]
    if (extraction.genre) masterLines.push(`- **题材**：${extraction.genre}`)
    if (extraction.premise) masterLines.push(`- **核心故事核**：${extraction.premise}`)
    if (extraction.worldOverview) masterLines.push(`- **世界观概览**：${extraction.worldOverview}`)
    if (extraction.genre || extraction.premise || extraction.worldOverview) masterLines.push("")
    masterLines.push("## 第1卷 分章大纲", "", ...chapterOutlineSections)
    fs.writeFileSync(outlinePath, `${masterLines.join("\n").trimEnd()}\n`, "utf-8")
  }
  writtenOutlineFiles.unshift(outlinePath)

  return { outlinePath, writtenOutlineFiles, outlineMap }
}

function ensureLongWorkspaceScaffold(targetDir: string, title: string, protagonistName: string): boolean {
  const hasConfig =
    fs.existsSync(path.join(targetDir, "opentrope.json")) ||
    fs.existsSync(path.join(targetDir, "opentrope.jsonc"))
  const hasDb = fs.existsSync(path.join(targetDir, "追踪", "state.db"))
  const needsInit = !hasConfig && !hasDb

  for (const sub of [
    "设定/角色",
    "设定/世界观",
    "设定/势力",
    "设定/文风",
    "设定/预设",
    "大纲",
    "正文",
    "对标",
    "追踪/branches",
    ".opentrope",
  ]) {
    fs.mkdirSync(path.join(targetDir, sub), { recursive: true })
  }

  const writeIfMissing = (relPath: string, content: string) => {
    const abs = path.join(targetDir, relPath)
    if (!fs.existsSync(abs)) {
      fs.writeFileSync(abs, content, "utf-8")
    }
  }

  if (needsInit) {
    writeIfMissing(
      "设定/题材定位.md",
      [
        `# 题材定位：《${title}》`,
        "",
        `- 书名：${title}`,
        "- 篇幅：长篇连载（手稿导入）",
        `- 第一主角：${protagonistName}`,
        "",
      ].join("\n"),
    )
    writeIfMissing("设定/全书梗概.md", `# 全书梗概：《${title}》\n\n由手稿导入初始化。\n`)
    writeIfMissing("设定/文风.md", `# 文风锚点：《${title}》\n\n保持与已导入章节一致的叙事节奏与笔法。\n`)
    writeIfMissing("大纲/大纲.md", `# 全书大纲：《${title}》\n\n## 第1卷\n`)
    writeIfMissing(
      "opentrope.json",
      `${JSON.stringify(
        {
          opentrope: {
            mode: "write",
            stream_to_disk: {
              enabled: true,
              strip_host_tools: true,
              clamp_tool_turn_temperature: 0.7,
              strip_prefill_on_tool_turns: true,
            },
            preset_bindings: [],
          },
        },
        null,
        2,
      )}\n`,
    )
    writeIfMissing(
      ".opentrope/project.json",
      `${JSON.stringify(
        {
          title,
          format: "long",
          protagonistName,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
    )
  }

  return needsInit
}

/**
 * Imports a novel manuscript (`.txt`, `.md`, `.epub`, `.docx`, or directory of
 * manuscript files) with encoding auto-detection (`UTF-8` / `UTF-16` / `GB18030`),
 * smart idempotent incremental chapter updates, per-chapter SQLite snapshots, and
 * optional non-destructive `chapter-extractor` reverse-engineering on the
 * `logistics` slot.
 */
export async function importManuscript(options: ManuscriptImportOptions): Promise<ManuscriptImportResult> {
  if (options.fromChapter !== undefined && (!Number.isInteger(options.fromChapter) || options.fromChapter < 1)) {
    throw new Error("Invalid --from-chapter value: expected a positive integer >= 1")
  }

  const targetDir = path.resolve(options.targetDir)
  const loaded = loadAndSplitManuscriptSource({
    sourcePath: options.sourcePath,
    manuscriptContent: options.manuscriptContent,
    manuscriptBase64: options.manuscriptBase64,
    manuscriptFilename: options.manuscriptFilename,
    manuscriptFiles: options.manuscriptFiles,
    splitRegex: options.splitRegex,
    encoding: options.encoding,
  })

  if (loaded.chapters.length === 0) {
    throw new Error("No non-empty manuscript content found to import")
  }

  const existing = scanExistingWorkspaceChapters(targetDir)
  const incremental = existing.chapters.length > 0

  const skippedChapters: SkippedManuscriptChapter[] = []
  const filteredByStart: SplitChapter[] = []

  for (const ch of loaded.chapters) {
    if (options.fromChapter !== undefined && ch.chapterNumber < options.fromChapter) {
      const targetPath = buildChapterFilePath(targetDir, ch.chapterNumber, ch.chapterTitle)
      skippedChapters.push({
        chapterNumber: ch.chapterNumber,
        chapterTitle: ch.chapterTitle,
        relativePath: path.relative(targetDir, targetPath).split(path.sep).join("/"),
        reason: "before_from_chapter",
      })
      continue
    }
    filteredByStart.push(ch)
  }

  const chaptersToWrite: SplitChapter[] = []
  if (options.append === true) {
    let nextNumber = existing.maxChapterNumber + 1
    for (const ch of filteredByStart) {
      chaptersToWrite.push({
        ...ch,
        chapterNumber: nextNumber,
      })
      nextNumber += 1
    }
  } else {
    for (const ch of filteredByStart) {
      const existingChapter = existing.byNumber.get(ch.chapterNumber)
      if (existingChapter) {
        const sameHash = hashChapterProseBody(ch.body) === existingChapter.contentHash
        skippedChapters.push({
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle || existingChapter.chapterTitle,
          relativePath: existingChapter.relativePath,
          reason: sameHash ? "already_imported_identical" : "existing_chapter_preserved",
        })
        continue
      }
      chaptersToWrite.push(ch)
    }
  }

  const title = options.title?.trim() || loaded.defaultTitle || path.basename(targetDir) || "未命名书目"
  const protagonistName = options.protagonistName?.trim() || "主角"
  const initializedWorkspace = ensureLongWorkspaceScaffold(targetDir, title, protagonistName)
  const variablesPath = path.join(targetDir, "追踪", "variables.current.json")

  if (chaptersToWrite.length === 0 && !initializedWorkspace) {
    return {
      ok: true,
      dir: targetDir,
      title,
      initializedWorkspace,
      sourceKind: loaded.sourceKind,
      sourceFiles: loaded.sourceFiles,
      chapters: [],
      skippedChapters,
      detectedEncoding: loaded.detectedEncoding,
      detectedFormat: loaded.detectedFormat,
      incremental,
      usedLlm: false,
      reverseEngineered: false,
      writtenCardFiles: [],
      writtenLorebookFiles: [],
      writtenOutlineFiles: [],
      ...(fs.existsSync(variablesPath) ? { variablesPath } : {}),
      warnings: [],
    }
  }

  const warnings: string[] = []
  const importedChapters: ImportedManuscriptChapter[] = []
  const outlinePathsByChapter = new Map<number, string>()

  const store = new StoryStateStore({
    projectRoot: targetDir,
    autoSyncFiles: false,
    initialVariables: createDefaultNovelSchema({
      position: {
        volume: 1,
        chapter: 0,
        story_time: "开篇",
        scene: "初始场景",
      },
      characters: {
        [protagonistName]: {
          identity: "主角",
          location: "初始场景",
          goal: "待定",
          state: "正常",
          resources: [],
          relationships: {},
          knowledge: [],
        },
      },
    }) as unknown as VariableTree,
  })

  let usedLlm = false
  let reverseEngineered = false
  let writtenCardFiles: string[] = []
  let writtenLorebookFiles: string[] = []
  let writtenOutlineFiles: string[] = []
  let outlinePath: string | undefined

  try {
    // 1. Write ONLY new chapters to `正文/第XXX章_标题.md` and commit per-chapter snapshots
    for (const ch of chaptersToWrite) {
      const finalMd = ensureChapterHeading(ch.body, ch.chapterNumber, ch.chapterTitle)
      const chapterFilePath = buildChapterFilePath(targetDir, ch.chapterNumber, ch.chapterTitle)
      fs.mkdirSync(path.dirname(chapterFilePath), { recursive: true })
      fs.writeFileSync(chapterFilePath, finalMd, "utf-8")

      const snapshot = store.commitChapterSnapshot({
        branchId: MAIN_BRANCH_ID,
        chapterNumber: ch.chapterNumber,
        title: ch.chapterTitle || `第${ch.chapterNumber}章`,
        content: finalMd,
        metadata: {
          filePath: chapterFilePath,
          source: "import-manuscript",
          ...(ch.sourceFile ? { sourceFile: ch.sourceFile } : {}),
        },
      })

      importedChapters.push({
        chapterNumber: ch.chapterNumber,
        chapterTitle: ch.chapterTitle,
        filePath: chapterFilePath,
        relativePath: path.relative(targetDir, chapterFilePath).split(path.sep).join("/"),
        snapshotId: snapshot.id,
        charCount: countChineseProseChars(finalMd),
        ...(ch.sourceFile ? { sourceFile: ch.sourceFile } : {}),
      })
    }

    // 2. Optional `chapter-extractor` reverse-engineering on `logistics` slot (ONLY newly imported chapters)
    if (options.deterministic !== true && options.chapterExtractor && chaptersToWrite.length > 0) {
      usedLlm = true
      const existingAssets = incremental ? collectExistingWorkspaceAssets(targetDir) : undefined
      const systemPrompt = buildChapterExtractorSystemPrompt(options.templateLoader)
      const batches = chunkChaptersForExtraction(chaptersToWrite)
      const parsedBatches: ManuscriptExtractionPayload[] = []

      for (let idx = 0; idx < batches.length; idx += 1) {
        const prompt = buildChapterExtractorPrompt({
          bookTitle: title,
          protagonistName: options.protagonistName,
          batchIndex: idx,
          totalBatches: batches.length,
          chapters: batches[idx],
          ...(existingAssets
            ? {
                existingCharacterNames: existingAssets.characterNames,
                existingLorebookKeys: existingAssets.lorebookKeys,
              }
            : {}),
        })
        try {
          const rawResponse = await options.chapterExtractor(prompt, systemPrompt)
          parsedBatches.push(parseManuscriptExtractionJson(rawResponse))
        } catch (err) {
          warnings.push(
            `chapter-extractor batch ${idx + 1}/${batches.length} failed: ${
              err instanceof Error ? err.message : String(err)
            }`,
          )
        }
      }

      if (parsedBatches.length > 0) {
        const merged = mergeExtractionBatches(parsedBatches)

        const projected = await projectExtractedAssetsToWorkspace(
          targetDir,
          title,
          merged,
          options.protagonistName,
          existingAssets,
        )
        writtenCardFiles = projected.cardFiles
        writtenLorebookFiles = projected.lorebookFiles

        const outlines = writeOutlinesFromExtraction(
          targetDir,
          title,
          chaptersToWrite,
          merged,
          incremental,
        )
        outlinePath = outlines.outlinePath
        writtenOutlineFiles = outlines.writtenOutlineFiles
        for (const ch of chaptersToWrite) {
          const chOutline = path.join(targetDir, "大纲", `细纲_第${padChapterNumber(ch.chapterNumber)}章.md`)
          if (fs.existsSync(chOutline)) {
            outlinePathsByChapter.set(ch.chapterNumber, chOutline)
          }
        }

        const summaryEngine = new SummaryEngine(store)
        for (const ch of importedChapters) {
          const chOutline = outlines.outlineMap.get(ch.chapterNumber)
          if (!chOutline?.summary) continue
          summaryEngine.recordChapterSummary({
            branchId: MAIN_BRANCH_ID,
            volumeNumber: 1,
            chapterNumber: ch.chapterNumber,
            title: chOutline.chapterTitle || ch.chapterTitle || `第${ch.chapterNumber}章`,
            content: chOutline.summary,
            keyFacts: chOutline.keyEvents ? [...chOutline.keyEvents] : [],
            sourceSnapshotIds: [ch.snapshotId],
          })
        }

        const extractedVarTree = buildInitialVariableTree(merged, chaptersToWrite, options.protagonistName)
        if (incremental) {
          const currentHeadVars = store.getBranchHead(MAIN_BRANCH_ID).variables
          const mergedVars = mergeIncrementalVariables(currentHeadVars, extractedVarTree)
          store.commitVariableCheckpoint(MAIN_BRANCH_ID, {
            title: "Incremental manuscript import variable merge",
            variables: mergedVars,
          })
        } else {
          if (initializedWorkspace) {
            const rootSnap = store.getRootSnapshot(MAIN_BRANCH_ID)
            if (rootSnap) {
              store.updateSnapshotRecord(rootSnap.id, { variables: extractedVarTree })
            }
          }
          store.commitVariableCheckpoint(MAIN_BRANCH_ID, {
            title: "Manuscript reverse-engineering initial variables",
            variables: extractedVarTree,
          })
        }
        reverseEngineered = true
      }
    }

    store.syncDerivedViews()
  } finally {
    store.close()
  }

  const finalChapters = importedChapters.map((ch) => {
    const chOutlinePath = outlinePathsByChapter.get(ch.chapterNumber)
    return chOutlinePath ? { ...ch, outlinePath: chOutlinePath } : ch
  })

  return {
    ok: true,
    dir: targetDir,
    title,
    initializedWorkspace,
    sourceKind: loaded.sourceKind,
    sourceFiles: loaded.sourceFiles,
    chapters: finalChapters,
    skippedChapters,
    detectedEncoding: loaded.detectedEncoding,
    detectedFormat: loaded.detectedFormat,
    incremental,
    usedLlm,
    ...(usedLlm && options.resolvedModel ? { resolvedModel: options.resolvedModel } : {}),
    reverseEngineered,
    writtenCardFiles,
    writtenLorebookFiles,
    writtenOutlineFiles,
    ...(outlinePath ? { outlinePath } : {}),
    ...(fs.existsSync(variablesPath) ? { variablesPath } : {}),
    warnings,
  }
}

export class ManuscriptImporter {
  async importManuscript(options: ManuscriptImportOptions): Promise<ManuscriptImportResult> {
    return importManuscript(options)
  }
}
