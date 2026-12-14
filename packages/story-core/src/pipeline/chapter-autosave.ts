/**
 * @opentrope/story-core — Narrative Writer Chapter Auto-Save Helper
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Deterministically cleans `narrative-writer` output (preset + card regex scripts,
 * thinking tags, inline variable tags, legacy status panels, and frontend HTML),
 * resolves chapter number & title from the first heading line (or scans `正文/` for
 * `max + 1`), backs up any existing draft into `正文/.history/`, and atomically writes
 * `正文/第XXX章_章名.md` (or `正文/第XXX章.md`).
 */

import fs from "node:fs"
import path from "node:path"
import type { PresetRegexScript, TavernCompatBridge } from "../types.ts"
import { StackedProseCleaner, type ProseCleaningResult } from "./prose-cleaner.ts"
import {
  buildChapterFilePath,
  countChineseProseChars,
  ensureChapterHeading,
} from "./stream-to-disk.ts"

export interface ParsedChapterHeading {
  readonly chapterNumber: number
  readonly chapterTitle: string
  readonly hasMarkdownHeading: boolean
}

export interface PersistNarrativeWriterDraftOptions {
  readonly bookRoot: string
  readonly rawOutput: string
  readonly presetRegexScripts?: PresetRegexScript[]
  readonly cardRegexScripts?: PresetRegexScript[]
  readonly tavernCompat?: TavernCompatBridge
  readonly cleaner?: StackedProseCleaner
  readonly now?: Date
}

export type PersistNarrativeWriterDraftResult =
  | {
      readonly saved: true
      readonly chapterNumber: number
      readonly chapterTitle: string
      readonly outputPath: string
      readonly relativePath: string
      readonly backupPath?: string
      readonly relativeBackupPath?: string
      readonly charCount: number
      readonly cleaning: ProseCleaningResult
      readonly headingDetected: boolean
    }
  | {
      readonly saved: false
      readonly reason: "empty_input" | "empty_after_cleaning"
      readonly cleaning?: ProseCleaningResult
    }

const CHINESE_DIGITS: Readonly<Record<string, number>> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

const CHINESE_UNITS: Readonly<Record<string, number>> = {
  十: 10,
  百: 100,
  千: 1000,
}

const CHAPTER_HEADING_REGEX =
  /^(#{1,3}\s*)?第\s*([0-9]+|[零〇一二两三四五六七八九十百千万]+)\s*章(?:(?:\s*[:：\-—·_|]+\s*|\s+|(?=[《]))(.*))?$/

const CHAPTER_FILENAME_REGEX = /^第([0-9]+|[零〇一二两三四五六七八九十百千万]+)章/

function parseChineseUnder10000(raw: string): number | null {
  if (!raw) return 0
  const hasUnit = [...raw].some((ch) => Object.hasOwn(CHINESE_UNITS, ch))
  if (!hasUnit && raw.length > 1) {
    let value = 0
    for (const ch of raw) {
      const digit = CHINESE_DIGITS[ch]
      if (digit === undefined) return null
      value = value * 10 + digit
    }
    return value
  }

  let total = 0
  let currentDigit: number | null = null
  for (const ch of raw) {
    if (Object.hasOwn(CHINESE_DIGITS, ch)) {
      currentDigit = CHINESE_DIGITS[ch]
      continue
    }
    if (Object.hasOwn(CHINESE_UNITS, ch)) {
      const unit = CHINESE_UNITS[ch]
      const factor = currentDigit === null ? 1 : currentDigit
      total += factor * unit
      currentDigit = null
      continue
    }
    return null
  }
  if (currentDigit !== null) {
    total += currentDigit
  }
  return total
}

export function parseChineseOrArabicNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }

  const wanParts = trimmed.split("万")
  if (wanParts.length > 2) return null
  if (wanParts.length === 2) {
    const highRaw = wanParts[0] ?? ""
    const lowRaw = wanParts[1] ?? ""
    if (!highRaw) return null
    const high = parseChineseUnder10000(highRaw)
    const low = parseChineseUnder10000(lowRaw)
    if (high === null || low === null) return null
    const combined = high * 10000 + low
    return combined > 0 ? combined : null
  }

  const value = parseChineseUnder10000(trimmed)
  return value !== null && value > 0 ? value : null
}

function normalizeParsedTitle(rawTitle: string | undefined): string {
  if (!rawTitle) return ""
  const trimmed = rawTitle.trim().replace(/\s*#+\s*$/, "").trim()
  if (!trimmed) return ""
  if (trimmed.startsWith("《") && trimmed.endsWith("》") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

export function parseChapterHeadingLine(line: string): ParsedChapterHeading | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const match = CHAPTER_HEADING_REGEX.exec(trimmed)
  if (!match) return null
  const chapterNumber = parseChineseOrArabicNumber(match[2] ?? "")
  if (chapterNumber === null) return null
  return {
    chapterNumber,
    chapterTitle: normalizeParsedTitle(match[3]),
    hasMarkdownHeading: Boolean(match[1]),
  }
}

export function resolveNextChapterNumberFromDisk(bookRoot: string): number {
  const bodyDir = path.join(bookRoot, "正文")
  if (!fs.existsSync(bodyDir)) return 1
  let maxChapter = 0
  for (const entry of fs.readdirSync(bodyDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    if (!entry.name.toLowerCase().endsWith(".md")) continue
    const match = CHAPTER_FILENAME_REGEX.exec(entry.name)
    if (!match?.[1]) continue
    const num = parseChineseOrArabicNumber(match[1])
    if (num !== null && num > maxChapter) {
      maxChapter = num
    }
  }
  return maxChapter + 1
}

export function formatBackupTimestamp(date: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, "0")
  const y = date.getFullYear()
  const m = pad2(date.getMonth() + 1)
  const d = pad2(date.getDate())
  const hh = pad2(date.getHours())
  const mm = pad2(date.getMinutes())
  const ss = pad2(date.getSeconds())
  return `${y}${m}${d}-${hh}${mm}${ss}`
}

function allocateBackupPath(bookRoot: string, targetPath: string, now: Date): string {
  const historyDir = path.join(bookRoot, "正文", ".history")
  const baseName = path.basename(targetPath, ".md")
  const stamp = formatBackupTimestamp(now)

  const initial = path.join(historyDir, `${baseName}.${stamp}.md`)
  if (!fs.existsSync(initial)) return initial

  const ms = String(now.getMilliseconds()).padStart(3, "0")
  const withMs = path.join(historyDir, `${baseName}.${stamp}-${ms}.md`)
  if (!fs.existsSync(withMs)) return withMs

  let counter = 1
  while (true) {
    const candidate = path.join(historyDir, `${baseName}.${stamp}-${ms}-${counter}.md`)
    if (!fs.existsSync(candidate)) return candidate
    counter += 1
  }
}

function writeFileAtomically(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  const unique = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const tempPath = `${targetPath}.tmp-${unique}`
  fs.writeFileSync(tempPath, content, "utf-8")
  fs.renameSync(tempPath, targetPath)
}

function toPosixRelative(root: string, target: string): string {
  return path.relative(root, target).split(path.sep).join("/")
}

function formatChapterMarkdown(
  cleanedProse: string,
  chapterNumber: number,
  chapterTitle: string,
  parsedHeading: ParsedChapterHeading | null,
): string {
  const trimmed = cleanedProse.trim()
  if (!parsedHeading) {
    return ensureChapterHeading(trimmed, chapterNumber, chapterTitle)
  }
  if (parsedHeading.hasMarkdownHeading) {
    return `${trimmed}\n`
  }
  // Promote bare leading `第N章 标题` line to a markdown H2 heading without duplicating it.
  const lines = trimmed.split("\n")
  const firstNonEmptyIdx = lines.findIndex((line) => line.trim().length > 0)
  if (firstNonEmptyIdx === -1) {
    return ensureChapterHeading(trimmed, chapterNumber, chapterTitle)
  }
  const heading = chapterTitle ? `## 第${chapterNumber}章 ${chapterTitle}` : `## 第${chapterNumber}章`
  lines[firstNonEmptyIdx] = heading
  return `${lines.join("\n").trim()}\n`
}

export function persistNarrativeWriterDraft(
  options: PersistNarrativeWriterDraftOptions,
): PersistNarrativeWriterDraftResult {
  if (!options.rawOutput.trim()) {
    return { saved: false, reason: "empty_input" }
  }

  const cleaner = options.cleaner ?? new StackedProseCleaner()
  const cleaning = cleaner.clean(options.rawOutput, {
    mode: "write",
    presetRegexScripts: options.presetRegexScripts,
    cardRegexScripts: options.cardRegexScripts,
    stripThinking: true,
    stripInlineVariableTags: true,
    stripLegacyStatusBlocks: true,
    stripFrontendHtml: true,
    normalizeParagraphBreaks: true,
    tavernCompat: options.tavernCompat,
  })

  if (!cleaning.cleanedProse.trim()) {
    return { saved: false, reason: "empty_after_cleaning", cleaning }
  }

  const firstNonEmptyLine =
    cleaning.cleanedProse
      .split("\n")
      .find((line) => line.trim().length > 0) ?? ""
  const parsedHeading = parseChapterHeadingLine(firstNonEmptyLine)

  const chapterNumber = parsedHeading
    ? parsedHeading.chapterNumber
    : resolveNextChapterNumberFromDisk(options.bookRoot)
  const chapterTitle = parsedHeading ? parsedHeading.chapterTitle : ""

  const finalMarkdown = formatChapterMarkdown(
    cleaning.cleanedProse,
    chapterNumber,
    chapterTitle,
    parsedHeading,
  )
  const outputPath = buildChapterFilePath(options.bookRoot, chapterNumber, chapterTitle)

  let backupPath: string | undefined
  if (fs.existsSync(outputPath)) {
    const now = options.now ?? new Date()
    backupPath = allocateBackupPath(options.bookRoot, outputPath, now)
    fs.mkdirSync(path.dirname(backupPath), { recursive: true })
    fs.copyFileSync(outputPath, backupPath)
  }

  writeFileAtomically(outputPath, finalMarkdown)

  return {
    saved: true,
    chapterNumber,
    chapterTitle,
    outputPath,
    relativePath: toPosixRelative(options.bookRoot, outputPath),
    ...(backupPath
      ? {
          backupPath,
          relativeBackupPath: toPosixRelative(options.bookRoot, backupPath),
        }
      : {}),
    charCount: countChineseProseChars(finalMarkdown),
    cleaning,
    headingDetected: parsedHeading !== null,
  }
}

export function formatNarrativeWriterAutoSaveReport(
  result: PersistNarrativeWriterDraftResult,
  extras?: { readonly snapshotId?: string },
): string {
  if (!result.saved) {
    return [
      "---",
      "[OpenTrope Auto-Save]",
      "Skipped saving: assistant output contained no prose after cleaning; no chapter file was written.",
    ].join("\n")
  }

  const lines = [
    "---",
    "[OpenTrope Auto-Save]",
    `Saved chapter: ${result.relativePath} (${result.charCount} chars)`,
  ]
  if (result.relativeBackupPath) {
    lines.push(`Previous draft backed up to: ${result.relativeBackupPath}`)
  }
  if (extras?.snapshotId) {
    lines.push(`Committed snapshot: ${extras.snapshotId}`)
  }
  return lines.join("\n")
}
