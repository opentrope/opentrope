/**
 * @opentrope/story-core — Deterministic Chapter Quality, Wordcount, Punctuation & Integrity Checker
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * TypeScript implementation synced with `zenstory-ai/oh-story` (MIT) v0.14.0+:
 * `storyctl.js chapter check`, `wordcount_core.js`, and `normalize-punctuation.js`.
 * Performs deterministic platform word count bands (番茄/七猫/起点/晋江/短篇),
 * outline wordcount field parsing, punctuation checks & optional auto-fix,
 * duplicate heading detection, vertical-screen paragraph rhythm (竖屏网感) metrics,
 * and on-disk integrity checks.
 */

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  type AiPatternMode,
  type AiPatternReport,
  detectAiPatterns,
  inferAiPatternMode,
  loadStyleWhitelist,
} from "./ai-patterns.ts"

export type NovelPlatform = "番茄" | "七猫" | "起点" | "晋江" | "短篇"
export type PlatformAlias = NovelPlatform | "fanqie" | "qimao" | "qidian" | "jinjiang" | "short"
export type QuoteMode = "keep" | "curly" | "ascii" | "yan"
export type WordcountStatus = "internal_pass" | "borderline" | "under" | "over" | "invalid"
export type ChapterCheckStatus = "ready" | "review_required" | "needs_decision" | "blocked" | "invalid"

export interface PlatformWordcountSpec {
  platform: NovelPlatform
  format: AiPatternMode
  defaultTarget: number
  min: number
  max: number
}

export const PLATFORM_WORDCOUNT_BANDS: Readonly<Record<NovelPlatform, PlatformWordcountSpec>> = Object.freeze({
  番茄: Object.freeze({ platform: "番茄", format: "long", defaultTarget: 2200, min: 2000, max: 2500 }),
  七猫: Object.freeze({ platform: "七猫", format: "long", defaultTarget: 2150, min: 2000, max: 2400 }),
  起点: Object.freeze({ platform: "起点", format: "long", defaultTarget: 3000, min: 2800, max: 3500 }),
  晋江: Object.freeze({ platform: "晋江", format: "long", defaultTarget: 3000, min: 2800, max: 3500 }),
  短篇: Object.freeze({ platform: "短篇", format: "short", defaultTarget: 10500, min: 8000, max: 13000 }),
})

const PLATFORM_ALIAS_MAP: Readonly<Record<string, NovelPlatform>> = {
  番茄: "番茄",
  fanqie: "番茄",
  七猫: "七猫",
  qimao: "七猫",
  起点: "起点",
  qidian: "起点",
  晋江: "晋江",
  jinjiang: "晋江",
  短篇: "短篇",
  short: "短篇",
}

export function normalizePlatform(input?: PlatformAlias | string | null): NovelPlatform | null {
  if (!input) return null
  const key = String(input).trim().toLowerCase()
  return PLATFORM_ALIAS_MAP[key] ?? PLATFORM_ALIAS_MAP[String(input).trim()] ?? null
}

export interface WordcountBand {
  min: number
  max: number
  status?: "pass" | "fail"
}

export interface WordcountEvaluation {
  metric: "visible_chars_v1"
  platform: NovelPlatform | null
  target: number
  actual: number
  lineCount: number
  meanLineChars: number
  gt35LineCount: number
  internalBand: WordcountBand | null
  userBand: WordcountBand | null
  signedErrorPct: number | null
  absoluteErrorPct: number | null
  bandSource: "author" | "platform" | "default" | null
  status: WordcountStatus
  invalidReason: string | null
  compression: {
    mode: "single_pass_remove_only"
    removeToInternalBand: { min: number; max: number }
    removeToUserBand: { min: number; max: number }
  } | null
}

export interface PunctuationIssue {
  line: number
  column: number
  type: "ellipsis" | "em-dash" | "double-hyphen" | "markdown-divider" | "html-comment-unclosed" | "quote-style"
  message: string
}

export interface PunctuationCheckResult {
  output: string
  changed: boolean
  findings: PunctuationIssue[]
}

export interface DuplicateHeadingIssue {
  line: number
  firstLine: number
  type: "duplicate-chapter-heading" | "duplicate-markdown-heading"
  heading: string
  message: string
}

export interface ParagraphRhythmMetrics {
  paragraphs: number
  shortParagraphs: number
  shortParagraphRatio: number | null
  paragraphMedianChars: number | null
  paragraphsOver100: number
  dialogueParagraphCount: number
  dialogueParagraphRatio: number | null
  narrativeSentences: number
  narrativeSentenceMedian: number | null
  pureNarrationMedian: number | null
  dialogueParagraphMedian: number | null
  bodyActionSentenceRatio: number | null
  thoughtCausalSentenceRatio: number | null
  colloquialConnectivesPer1k: number | null
  tcBaRatio: number | null
  verticalReadingRating: "good" | "too_dense" | "too_fragmented" | "camera_report" | "insufficient_data"
  advisories: Array<{ code: string; message: string }>
  humanReference: {
    shortParagraphRatio: number
    shortParagraphRange: [number, number]
    narrativeSentenceMedian: number
    narrativeSentenceRange: [number, number]
    bodyActionSentenceRatio: number
    thoughtCausalSentenceRatio: number
    narrConnPer1k: number
  }
}

export interface DiskIntegrityResult {
  ok: boolean
  filePath: string
  exists: boolean
  byteLength: number
  utf8Valid: boolean
  nonEmpty: boolean
  sha256: string | null
  expectedSha256Matched: boolean | null
  filenameChapterNumber: number | null
  headingChapterNumber: number | null
  chapterNumberMatches: boolean | null
  errors: string[]
}

export interface ChapterCheckOptions {
  platform?: PlatformAlias
  mode?: AiPatternMode
  /** Alias for `mode` ("long" | "short") matching book format terminology. */
  format?: AiPatternMode
  target?: number
  authorRange?: { min: number; max: number } | null
  quoteMode?: QuoteMode
  fixPunctuation?: boolean
  whitelist?: string[]
  respectSkip?: boolean
  includeAiPatterns?: boolean
  expectedSha256?: string
  expectedChapterNumber?: number
}

export interface OutlineWordcountTargetParse {
  status: "ok" | "missing" | "invalid" | "conflict"
  value: number | null
  raw: string[]
}

export interface OutlineWordcountRangeParse {
  status: "ok" | "missing" | "invalid"
  value: { min: number; max: number } | null
  raw: string[]
}

export interface OutlineWordcountMetricParse {
  ok: boolean
  raw: string[]
}

export interface ChapterCheckReport {
  status: ChapterCheckStatus
  chapterNumber: number | null
  platform: NovelPlatform | null
  mode: AiPatternMode
  wordcount: WordcountEvaluation
  punctuation: {
    passed: boolean
    fixed: boolean
    findings: PunctuationIssue[]
  }
  duplicateHeadings: DuplicateHeadingIssue[]
  rhythm: ParagraphRhythmMetrics
  aiPatterns: AiPatternReport | null
  diskIntegrity: DiskIntegrityResult | null
  blockingIssues: Array<{ source: string; type: string; line?: number; message: string }>
  reviewRequiredItems: Array<{ source: string; type: string; line?: number; message: string; excerpt?: string }>
  advisories: Array<{ source: string; type: string; line?: number; message: string }>
  availableActions: string[]
}

const WHITE_SPACE_CODEPOINTS = new Set([
  0x0009, 0x000a, 0x000b, 0x000c, 0x000d,
  0x0020, 0x0085, 0x00a0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
])

const FRONTMATTER_KEY_RE = /^[A-Za-z_\u3400-\u9FFF][^:\n]{0,80}:[ \t]*(?:.*)$/
const LEADING_BLANK_RE = /^[\u0009\u0020\u3000]*$/
const ATX_HEADING_RE = /^[\u0009\u0020]{0,3}#{1,6}[\u0009\u0020]+\S/
const STRUCTURAL_DIVIDER_RE = /^[-*_—─━=]{3,}$/
const QUOTED_RE = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g
const HAS_QUOTE_RE = /[“”「」『』"]/
const VIS_CHAR_RE = /[\u4e00-\u9fff\uff21-\uff5aA-Za-z0-9]/g
const COLLOQUIAL_CONN_RE =
  /但是|可是|不过|虽然|因为|所以|偏偏|干脆|其实|毕竟|竟然|居然|好在|幸好|倒也|哪知道|省得|免得|结果|反正|关键是|要不然|怪不得|难怪|只是|倒是|反倒|反而|索性|压根|谁知|谁料|原本|本来|终究|总归|哪怕|就算|只好|只得|愣是|硬是|却|才|便|正要|已经/g
const BODY_ACTION_SENTENCE_RE =
  /指尖|指腹|手指|指节|手背|掌心|拳头|手腕|袖口|衣角|喉结|眼眶|眼底|眸光|目光|视线|眼神|眉头|嘴角|唇角|肩膀|呼吸|伸手|抬手|探手|拿起|拿过|取出|取过|掏出|摸出|抓起|攥住|攥紧|握住|握紧|捏住|按住|压住|扣住|拢住|摩挲|推开|拉开|打开|关上|放下|递给|挑开|掀开|扯开|转身|回头|抬头|低头|弯腰|俯身|走到|走向|坐下|站起|盯着|扫过|看向|望向/
const THOUGHT_CAUSAL_SENTENCE_RE =
  /因为|所以|既然|省得|免得|要不然|否则|怪不得|难怪|偏偏|明明|反正|横竖|索性|干脆|好在|幸亏|毕竟|本来|原本|其实|说白了|说到底|知道|明白|清楚|觉得|以为|盘算|寻思|估摸|琢磨|怀疑|担心|害怕|后悔|心想|暗想|暗道|暗骂|腹诽|犯不着|舍不得|懒得|巴不得|跟明镜似的|没算到|哪料|谁料|谁知|打定主意|暗松|暗忖|思忖|心知肚明|心里有数|打的主意|料定|算准|压根|终究|总归|反倒|倒是/
const CHAPTER_HEADING_LINE_RE =
  /^(?:#{1,6}\s+)?第\s*([零〇一二三四五六七八九十百千万两0-9]+)\s*[章节回](?:$|[\s_：:——\-]+.*$)/

const SHORT_PARAGRAPH_CHARS = 20
const LONG_PARAGRAPH_CHARS = 100

// Outline wordcount field grammar synced from oh-story `wordcount_core.js`
const WORDCOUNT_METRIC_ID = "visible_chars_v1"
const OUTLINE_NUMBER_SRC = "([1-9][0-9]{0,2}(?:[,，][0-9]{3})+|[1-9][0-9]*)"
const OUTLINE_NOTE_SRC = "(?:[（(][^（）()]*[）)])?"
const OUTLINE_TARGET_VALUE_RE = new RegExp(`^(?:约|大约)?[ \\t]*${OUTLINE_NUMBER_SRC}[ \\t]*字?(?:左右)?[ \\t]*${OUTLINE_NOTE_SRC}$`)
const OUTLINE_RANGE_VALUE_RE = new RegExp(
  `^${OUTLINE_NUMBER_SRC}[ \\t]*字?[ \\t]*(?:-|~|～|—|–|－|至|到)[ \\t]*${OUTLINE_NUMBER_SRC}[ \\t]*字?[ \\t]*${OUTLINE_NOTE_SRC}$`,
)
const OUTLINE_METRIC_VALUE_RE = new RegExp(`^([A-Za-z0-9_-]+)[ \\t]*${OUTLINE_NOTE_SRC}$`)
const OUTLINE_HAS_DIGIT_RE = /[0-9０-９]/
const OUTLINE_CHAPTER_SLICE_HEADING_RE = /^#{2,3}[ \t]*第[ \t]*(\d+)[ \t]*章(?:[：:\s]|$)/

function extractOutlineFieldValues(text: string, label: string): string[] {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const pattern = new RegExp(
    `^[ \\t>]*(?:[-*+][ \\t]*)?(?:\\*\\*)?${escaped}(?:\\*\\*)?[ \\t]*[:：][ \\t]*(.*?)[ \\t]*$`,
    "gm",
  )
  const values: string[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    values.push(match[1]!.replace(/\*\*/g, "").trim())
  }
  return values
}

function parseFormattedNumber(raw: string): number {
  return Number(raw.replace(/[,，]/g, ""))
}

export function parseOutlineWordcountTarget(text: string): OutlineWordcountTargetParse {
  const normalized = normalizeNewlines(text).replace(/^\ufeff/, "")
  const raws = extractOutlineFieldValues(normalized, "字数目标").filter((raw) => OUTLINE_HAS_DIGIT_RE.test(raw))
  if (raws.length === 0) return { status: "missing", value: null, raw: raws }
  const matches = raws.map((raw) => OUTLINE_TARGET_VALUE_RE.exec(raw))
  if (!matches.every((m): m is RegExpExecArray => m !== null)) {
    return { status: "invalid", value: null, raw: raws }
  }
  const values = [...new Set(matches.map((m) => parseFormattedNumber(m[1]!)))].sort((a, b) => a - b)
  if (values.length !== 1) return { status: "conflict", value: null, raw: raws }
  return { status: "ok", value: values[0]!, raw: raws }
}

export function parseOutlineWordcountRange(text: string): OutlineWordcountRangeParse {
  const normalized = normalizeNewlines(text).replace(/^\ufeff/, "")
  const raws = extractOutlineFieldValues(normalized, "字数范围").filter((raw) => OUTLINE_HAS_DIGIT_RE.test(raw))
  if (raws.length === 0) return { status: "missing", value: null, raw: raws }
  const matches = raws.map((raw) => OUTLINE_RANGE_VALUE_RE.exec(raw))
  if (!matches.every((m): m is RegExpExecArray => m !== null)) {
    return { status: "invalid", value: null, raw: raws }
  }
  const pairKeys = [...new Set(matches.map((m) => `${parseFormattedNumber(m[1]!)}:${parseFormattedNumber(m[2]!)}`))]
  if (pairKeys.length !== 1) return { status: "invalid", value: null, raw: raws }
  const [low, high] = pairKeys[0]!.split(":").map(Number)
  if (low === undefined || high === undefined || low > high) {
    return { status: "invalid", value: null, raw: raws }
  }
  return { status: "ok", value: { min: low, max: high }, raw: raws }
}

export function parseOutlineWordcountMetric(text: string): OutlineWordcountMetricParse {
  const normalized = normalizeNewlines(text).replace(/^\ufeff/, "")
  const raws = extractOutlineFieldValues(normalized, "字数口径")
  const matches = raws.map((raw) => OUTLINE_METRIC_VALUE_RE.exec(raw))
  const ok =
    raws.length === 0 ||
    (matches.every((m): m is RegExpExecArray => m !== null) &&
      new Set(matches.map((m) => m[1]!)).size === 1 &&
      matches[0]![1] === WORDCOUNT_METRIC_ID)
  return { ok, raw: raws }
}

export function extractOutlineChapterSlice(text: string, chapter: number): string | null {
  const lines = normalizeNewlines(text).replace(/^\ufeff/, "").split("\n")
  let start = -1
  for (let i = 0; i < lines.length; i += 1) {
    const match = OUTLINE_CHAPTER_SLICE_HEADING_RE.exec(lines[i]!)
    if (match && Number(match[1]) === chapter) {
      start = i
      break
    }
  }
  if (start === -1) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (OUTLINE_CHAPTER_SLICE_HEADING_RE.test(lines[i]!)) {
      end = i
      break
    }
  }
  return lines.slice(start, end).join("\n")
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
}

function stripRecognizableFrontmatter(value: string): string {
  const lines = value.split("\n")
  if (!lines.length || lines[0] !== "---") return value
  const limit = Math.min(lines.length, 201)
  let closing = -1
  for (let i = 1; i < limit; i += 1) {
    if (lines[i] === "---" || lines[i] === "...") {
      closing = i
      break
    }
  }
  if (closing < 2 || !lines.slice(1, closing).some((line) => FRONTMATTER_KEY_RE.test(line))) {
    return value
  }
  return lines.slice(closing + 1).join("\n")
}

export function visibleChapterBody(value: string): string {
  let text = normalizeNewlines(value)
  if (text.startsWith("\ufeff")) text = text.slice(1)
  const lines = stripRecognizableFrontmatter(text).split("\n")
  while (lines.length > 0 && LEADING_BLANK_RE.test(lines[0]!)) {
    lines.shift()
  }
  if (lines.length > 0 && ATX_HEADING_RE.test(lines[0]!)) {
    lines.shift()
  }
  return lines.join("\n")
}

export function countVisibleChars(value: string): number {
  const body = visibleChapterBody(value)
  let count = 0
  for (const ch of body) {
    const cp = ch.codePointAt(0)
    if (cp !== undefined && !WHITE_SPACE_CODEPOINTS.has(cp)) {
      count += 1
    }
  }
  return count
}

function measureLineMetrics(value: string): {
  lineCount: number
  meanLineChars: number
  gt35LineCount: number
} {
  const body = visibleChapterBody(value)
  let lineCount = 0
  let totalVisible = 0
  let gt35LineCount = 0
  for (const rawLine of body.split("\n")) {
    let len = 0
    for (const ch of rawLine) {
      const cp = ch.codePointAt(0)
      if (cp !== undefined && !WHITE_SPACE_CODEPOINTS.has(cp)) len += 1
    }
    if (len === 0) continue
    lineCount += 1
    totalVisible += len
    if (len > 35) gt35LineCount += 1
  }
  return {
    lineCount,
    meanLineChars: lineCount > 0 ? Number((totalVisible / lineCount).toFixed(1)) : 0,
    gt35LineCount,
  }
}

export function evaluateWordcount(
  text: string,
  options: {
    platform?: PlatformAlias
    target?: number
    authorRange?: { min: number; max: number } | null
  } = {},
): WordcountEvaluation {
  const platform = normalizePlatform(options.platform)
  const spec = platform ? PLATFORM_WORDCOUNT_BANDS[platform] : null
  const target = options.target ?? spec?.defaultTarget ?? 2200

  if (!Number.isInteger(target) || target <= 0) {
    return {
      metric: "visible_chars_v1",
      platform,
      target,
      actual: 0,
      lineCount: 0,
      meanLineChars: 0,
      gt35LineCount: 0,
      internalBand: null,
      userBand: null,
      signedErrorPct: null,
      absoluteErrorPct: null,
      bandSource: null,
      status: "invalid",
      invalidReason: "INVALID_TARGET",
      compression: null,
    }
  }

  const authorRange = options.authorRange ?? null
  if (
    authorRange !== null &&
    (!Number.isInteger(authorRange.min) ||
      !Number.isInteger(authorRange.max) ||
      authorRange.min < 1 ||
      authorRange.min > authorRange.max)
  ) {
    return {
      metric: "visible_chars_v1",
      platform,
      target,
      actual: 0,
      lineCount: 0,
      meanLineChars: 0,
      gt35LineCount: 0,
      internalBand: null,
      userBand: null,
      signedErrorPct: null,
      absoluteErrorPct: null,
      bandSource: null,
      status: "invalid",
      invalidReason: "INVALID_RANGE",
      compression: null,
    }
  }

  const actual = countVisibleChars(text)
  const lineMetrics = measureLineMetrics(text)
  if (actual === 0) {
    return {
      metric: "visible_chars_v1",
      platform,
      target,
      actual: 0,
      ...lineMetrics,
      internalBand: null,
      userBand: null,
      signedErrorPct: null,
      absoluteErrorPct: null,
      bandSource: null,
      status: "invalid",
      invalidReason: "EMPTY_BODY",
      compression: null,
    }
  }

  let internal: { min: number; max: number }
  let user: { min: number; max: number }
  let bandSource: "author" | "platform" | "default"

  if (authorRange) {
    internal = { ...authorRange }
    user = { ...authorRange }
    bandSource = "author"
  } else if (spec && options.target === undefined) {
    // Use calibrated platform range directly as user band, with tight inner band
    user = { min: spec.min, max: spec.max }
    const bigTarget = BigInt(target)
    internal = {
      min: Math.max(spec.min, Number((bigTarget * 90n + 99n) / 100n)),
      max: Math.min(spec.max, Number((bigTarget * 112n) / 100n)),
    }
    bandSource = "platform"
  } else {
    const bigTarget = BigInt(target)
    internal = {
      min: Number((bigTarget * 88n + 99n) / 100n),
      max: Number((bigTarget * 112n) / 100n),
    }
    user = {
      min: Number((bigTarget * 85n + 99n) / 100n),
      max: Number((bigTarget * 115n) / 100n),
    }
    bandSource = "default"
  }

  const internalPass = internal.min <= actual && actual <= internal.max
  const userPass = user.min <= actual && actual <= user.max
  const status: WordcountStatus = internalPass
    ? "internal_pass"
    : userPass
      ? "borderline"
      : actual < user.min
        ? "under"
        : "over"

  const signedError = (actual - target) / target
  const compression =
    status === "over"
      ? {
          mode: "single_pass_remove_only" as const,
          removeToInternalBand: {
            min: Math.max(0, actual - internal.max),
            max: Math.max(0, actual - internal.min),
          },
          removeToUserBand: {
            min: Math.max(0, actual - user.max),
            max: Math.max(0, actual - user.min),
          },
        }
      : null

  return {
    metric: "visible_chars_v1",
    platform,
    target,
    actual,
    ...lineMetrics,
    internalBand: { ...internal, status: internalPass ? "pass" : "fail" },
    userBand: { ...user, status: userPass ? "pass" : "fail" },
    signedErrorPct: Number(signedError.toFixed(4)),
    absoluteErrorPct: Number(Math.abs(signedError).toFixed(4)),
    bandSource,
    status,
    invalidReason: null,
    compression,
  }
}

// --- Punctuation normalization (parity with normalize-punctuation.js) ---

function splitLinesKeepingEndings(input: string): { lines: string[]; endings: string[] } {
  const lines: string[] = []
  const endings: string[] = []
  let cursor = 0
  while (cursor < input.length) {
    const nl = input.indexOf("\n", cursor)
    if (nl === -1) {
      lines.push(input.slice(cursor))
      endings.push("")
      break
    }
    const crlf = nl > cursor && input[nl - 1] === "\r"
    lines.push(input.slice(cursor, crlf ? nl - 1 : nl))
    endings.push(crlf ? "\r\n" : "\n")
    cursor = nl + 1
  }
  return { lines, endings }
}

function htmlCommentSpans(line: string, openBefore: boolean): { spans: Array<[number, number]>; open: boolean } {
  const spans: Array<[number, number]> = []
  let open = openBefore
  let cursor = 0
  while (cursor < line.length) {
    if (open) {
      const close = line.indexOf("-->", cursor)
      if (close === -1) {
        spans.push([cursor, line.length])
        return { spans, open: true }
      }
      spans.push([cursor, close + 3])
      cursor = close + 3
      open = false
      continue
    }
    const start = line.indexOf("<!--", cursor)
    if (start === -1) break
    cursor = start
    open = true
  }
  return { spans, open }
}

function whitelistSpans(line: string, whitelist: readonly string[]): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  for (const literal of whitelist) {
    if (!literal) continue
    let at = line.indexOf(literal)
    while (at !== -1) {
      spans.push([at, at + literal.length])
      at = line.indexOf(literal, at + 1)
    }
  }
  return spans
}

function insideSpans(start: number, end: number, spans: ReadonlyArray<[number, number]>): boolean {
  return spans.some(([s, e]) => start < e && end > s)
}

function quoteSpans(line: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  const stack: Array<{ ch: string; at: number }> = []
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!
    if (ch === '"' && stack.length > 0 && stack[stack.length - 1]!.ch === '"') {
      const open = stack.pop()!
      if (stack.length === 0) spans.push([open.at + 1, i])
    } else if (ch === '"' || ch === "“" || ch === "「" || ch === "『") {
      stack.push({ ch, at: i })
    } else if ((ch === "”" || ch === "」" || ch === "』") && stack.length > 0) {
      const open = stack.pop()!
      if (stack.length === 0) spans.push([open.at + 1, i])
    }
  }
  if (stack.length > 0) spans.push([stack[0]!.at + 1, line.length])
  return spans
}

function previousNonSpace(text: string, index: number): string {
  for (let i = index; i >= 0; i -= 1) {
    if (!/\s/.test(text[i]!)) return text[i]!
  }
  return ""
}

function nextNonSpace(text: string, index: number): string {
  for (let i = index; i < text.length; i += 1) {
    if (!/\s/.test(text[i]!)) return text[i]!
  }
  return ""
}

function normalizePausePunctuationPass(
  line: string,
  lineNo: number,
  protectedSpans: ReadonlyArray<[number, number]>,
): { line: string; findings: PunctuationIssue[] } {
  const findings: PunctuationIssue[] = []
  const dashUnit = "(?:—+[-—]*|-+—+[-—]*|--+)"
  const ellipsisUnit = "(?:\\.+…+[.…]*|…+\\.+[.…]*|…+|\\.{3,}|。{3,})"
  const pattern = new RegExp(`${dashUnit}${ellipsisUnit}|${ellipsisUnit}${dashUnit}|${ellipsisUnit}|${dashUnit}`, "g")
  const quotes = quoteSpans(line)
  let output = ""
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(line)) !== null) {
    const token = match[0]!
    if (insideSpans(match.index, match.index + token.length, protectedSpans)) continue

    const inDialogueQuote = insideSpans(match.index, match.index + token.length, quotes)
    const hasEllipsis = /[…。]|\.{3,}/.test(token)
    const hasDash = /[—-]/.test(token)

    if (hasEllipsis && hasDash) {
      const merged = lastIndex === match.index && output.endsWith("……")
      const replacement = merged ? "" : "……"
      output += line.slice(lastIndex, match.index) + replacement
      lastIndex = match.index + token.length
      findings.push({
        line: lineNo,
        column: match.index + 1,
        type: token.startsWith("-") ? "double-hyphen" : "em-dash",
        message: "粘连的破折号与省略号统一为「……」。",
      })
      continue
    }

    if (hasEllipsis) {
      const merged = lastIndex === match.index && output.endsWith("……")
      const replacement = merged ? "" : "……"
      output += line.slice(lastIndex, match.index) + replacement
      lastIndex = match.index + token.length
      if (replacement !== token) {
        findings.push({
          line: lineNo,
          column: match.index + 1,
          type: "ellipsis",
          message: "非标省略号统一为「……」。",
        })
      }
      continue
    }

    if (hasDash) {
      const before = previousNonSpace(line, match.index - 1)
      const after = nextNonSpace(line, match.index + token.length)
      if (token.startsWith("-") && /\d/.test(before) && /\d/.test(after)) {
        output += line.slice(lastIndex, match.index) + "到"
        findings.push({
          line: lineNo,
          column: match.index + 1,
          type: "double-hyphen",
          message: "数字区间双连字符替换为「到」。",
        })
        lastIndex = match.index + token.length
        continue
      }
      const merged = lastIndex === match.index && output.endsWith("——")
      const replacement = merged ? "" : "——"
      output += line.slice(lastIndex, match.index) + replacement
      lastIndex = match.index + token.length
      if (replacement !== token) {
        findings.push({
          line: lineNo,
          column: match.index + 1,
          type: token.startsWith("-") ? "double-hyphen" : "em-dash",
          message: inDialogueQuote ? "引号内破折号统一为「——」。" : "非标破折号统一为「——」。",
        })
      }
    }
  }

  output += line.slice(lastIndex)
  return { line: output, findings }
}

function normalizeQuotesLine(
  line: string,
  quoteMode: QuoteMode,
  quoteState: { stack: Array<"outer" | "inner">; yanOpen: boolean },
  lineNo: number,
  protectedSpans: ReadonlyArray<[number, number]>,
): { line: string; findings: PunctuationIssue[] } {
  if (quoteMode === "keep") return { line, findings: [] }
  const findings: PunctuationIssue[] = []
  let output = ""
  const isAsciiWord = (ch: string | undefined): boolean => /[A-Za-z0-9_]/.test(ch ?? "")

  if (quoteMode === "curly") {
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!
      if (insideSpans(i, i + 1, protectedSpans)) {
        output += ch
        continue
      }
      let replacement = ch
      if (ch === "“" || ch === "「" || ch === "『") {
        const level = quoteState.stack.length === 0 ? "outer" : "inner"
        quoteState.stack.push(level)
        replacement = level === "outer" ? "“" : "‘"
      } else if (ch === "‘") {
        quoteState.stack.push("inner")
        replacement = "‘"
      } else if (ch === "”" || ch === "」" || ch === "』") {
        const level = quoteState.stack.pop() ?? "outer"
        replacement = level === "inner" ? "’" : "”"
      } else if (ch === "’") {
        if (!isAsciiWord(line[i - 1]) || !isAsciiWord(line[i + 1])) {
          if (quoteState.stack[quoteState.stack.length - 1] === "inner") quoteState.stack.pop()
        }
        replacement = "’"
      } else if (ch === '"') {
        if (quoteState.stack[quoteState.stack.length - 1] === "outer") {
          quoteState.stack.pop()
          replacement = "”"
        } else {
          quoteState.stack.push("outer")
          replacement = "“"
        }
      } else if (ch === "'" && !(isAsciiWord(line[i - 1]) && isAsciiWord(line[i + 1]))) {
        if (quoteState.stack[quoteState.stack.length - 1] === "inner") {
          quoteState.stack.pop()
          replacement = "’"
        } else {
          quoteState.stack.push("inner")
          replacement = "‘"
        }
      }
      output += replacement
      if (replacement !== ch) {
        findings.push({
          line: lineNo,
          column: i + 1,
          type: "quote-style",
          message: "按 quoteMode=curly 转为中文弯引号。",
        })
      }
    }
    return { line: output, findings }
  }

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!
    if (insideSpans(i, i + 1, protectedSpans)) {
      output += ch
      continue
    }
    if (quoteMode === "ascii" && /[「」『』“”]/.test(ch)) {
      output += '"'
      findings.push({ line: lineNo, column: i + 1, type: "quote-style", message: "按 quoteMode=ascii 转为半角双引号。" })
      continue
    }
    if (quoteMode === "yan" && (ch === '"' || ch === "“" || ch === "”")) {
      const replacement = quoteState.yanOpen || ch === "”" ? "」" : "「"
      output += replacement
      quoteState.yanOpen = replacement === "「"
      findings.push({ line: lineNo, column: i + 1, type: "quote-style", message: "按 quoteMode=yan 转为盐言引号。" })
      continue
    }
    output += ch
  }
  return { line: output, findings }
}

export function checkAndNormalizePunctuation(
  input: string,
  options: { quoteMode?: QuoteMode; whitelist?: readonly string[] } = {},
): PunctuationCheckResult {
  const quoteMode = options.quoteMode ?? "keep"
  const whitelist = options.whitelist ?? []
  const { lines, endings } = splitLinesKeepingEndings(input)

  const findings: PunctuationIssue[] = []
  const outputLines: string[] = []

  // Detect YAML frontmatter
  let inFrontMatter = false
  if (lines[0]?.trim() === "---") {
    let sawField = false
    for (let i = 1; i < Math.min(lines.length, 40); i += 1) {
      const t = lines[i]!.trim()
      if (t === "---") {
        inFrontMatter = sawField
        break
      }
      if (/^[A-Za-z0-9_\u3400-\u9fff-]+:\s*/.test(t)) sawField = true
    }
  }

  const commentCloseAhead = new Array<boolean>(lines.length + 1).fill(false)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    commentCloseAhead[i] = lines[i]!.includes("-->") || commentCloseAhead[i + 1]!
  }

  let fence: { char: string; len: number } | null = null
  let commentOpen = false
  let commentStart: { line: number; col: number } | null = null
  const quoteState: { stack: Array<"outer" | "inner">; yanOpen: boolean } = { stack: [], yanOpen: false }

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1
    let line = lines[i]!
    const ending = endings[i]!
    const trimmed = line.trim()

    if (commentOpen && !commentCloseAhead[i]) {
      findings.push({
        line: commentStart?.line ?? lineNo,
        column: commentStart?.col ?? 1,
        type: "html-comment-unclosed",
        message: "HTML 注释未闭合；后续内容仍按正文检查。",
      })
      commentOpen = false
      commentStart = null
    }

    if (inFrontMatter) {
      outputLines.push(line + ending)
      if (i > 0 && trimmed === "---") inFrontMatter = false
      continue
    }

    if (fence) {
      outputLines.push(line + ending)
      const closeRe = new RegExp(`^ {0,3}(${fence.char}{3,})[\\t ]*$`)
      const closeMatch = closeRe.exec(line)
      if (closeMatch && closeMatch[1]!.length >= fence.len) fence = null
      continue
    }

    const openFence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (openFence && !(openFence[1]![0] === "`" && openFence[2]!.includes("`"))) {
      fence = { char: openFence[1]![0]!, len: openFence[1]!.length }
      outputLines.push(line + ending)
      continue
    }

    if (trimmed === "---" && !commentOpen) {
      findings.push({
        line: lineNo,
        column: line.indexOf("-") + 1,
        type: "markdown-divider",
        message: "正文中不要使用 markdown 分隔线（---）；建议移除。",
      })
      continue
    }

    const commentOpenBefore: boolean = commentOpen
    let current = line
    let firstPassFindings: PunctuationIssue[] | null = null
    let commentOpenAfter: boolean = commentOpen

    for (let iter = 0; iter < 8; iter += 1) {
      const comments = htmlCommentSpans(current, commentOpenBefore)
      commentOpenAfter = comments.open
      const protectedSpans = comments.spans.concat(whitelistSpans(current, whitelist))
      const pass = normalizePausePunctuationPass(current, lineNo, protectedSpans)
      if (firstPassFindings === null) firstPassFindings = pass.findings
      if (pass.line === current) break
      current = pass.line
    }

    if (firstPassFindings) findings.push(...firstPassFindings)
    line = current
    commentOpen = commentOpenAfter
    if (!commentOpenBefore && commentOpen) {
      commentStart = { line: lineNo, col: Math.max(1, line.lastIndexOf("<!--") + 1) }
    } else if (!commentOpen) {
      commentStart = null
    }

    const quoteProtected = htmlCommentSpans(line, commentOpenBefore).spans.concat(whitelistSpans(line, whitelist))
    const qRes = normalizeQuotesLine(line, quoteMode, quoteState, lineNo, quoteProtected)
    findings.push(...qRes.findings)
    line = qRes.line

    outputLines.push(line + ending)
  }

  if (commentOpen) {
    findings.push({
      line: commentStart?.line ?? lines.length,
      column: commentStart?.col ?? 1,
      type: "html-comment-unclosed",
      message: "HTML 注释未闭合；后续内容仍按正文检查。",
    })
  }

  const output = outputLines.join("")
  return { output, changed: output !== input, findings }
}

// --- Duplicate heading detector ---

function normalizeHeadingKey(raw: string): string {
  return raw
    .replace(/^#{1,6}\s*/, "")
    .replace(/[\s_：:——\-]+/g, "")
    .trim()
}

export function detectDuplicateHeadings(text: string): DuplicateHeadingIssue[] {
  const normalized = stripRecognizableFrontmatter(normalizeNewlines(text).replace(/^\ufeff/, ""))
  const lines = normalized.split("\n")
  const issues: DuplicateHeadingIssue[] = []

  const seenChapterHeadings: Array<{ line: number; raw: string; normalized: string }> = []
  const seenMarkdownHeadings = new Map<string, number>()

  let fence = false
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim()
    if (/^(?:`{3,}|~{3,})/.test(trimmed)) {
      fence = !fence
      continue
    }
    if (fence || !trimmed) continue

    const isAtx = ATX_HEADING_RE.test(trimmed)
    const isChapterLine = CHAPTER_HEADING_LINE_RE.test(trimmed) && trimmed.length <= 60

    if (isChapterLine) {
      const key = normalizeHeadingKey(trimmed)
      if (seenChapterHeadings.length > 0) {
        const first = seenChapterHeadings[0]!
        issues.push({
          line: i + 1,
          firstLine: first.line,
          type: "duplicate-chapter-heading",
          heading: trimmed,
          message: `检测到重复章标题（第 ${i + 1} 行「${trimmed}」，与第 ${first.line} 行「${first.raw}」重复）；单章正文只保留顶部一处章标题。`,
        })
      }
      seenChapterHeadings.push({ line: i + 1, raw: trimmed, normalized: key })
      if (isAtx) seenMarkdownHeadings.set(key, seenMarkdownHeadings.get(key) ?? i + 1)
      continue
    }

    if (isAtx) {
      const key = normalizeHeadingKey(trimmed)
      const prevLine = seenMarkdownHeadings.get(key)
      if (prevLine !== undefined) {
        issues.push({
          line: i + 1,
          firstLine: prevLine,
          type: "duplicate-markdown-heading",
          heading: trimmed,
          message: `检测到重复标题（第 ${i + 1} 行与第 ${prevLine} 行相同：「${trimmed}」）。`,
        })
      } else {
        seenMarkdownHeadings.set(key, i + 1)
      }
    }
  }

  return issues
}

// --- Paragraph rhythm & vertical-screen reading metrics (竖屏网感) ---

function charLen(str: string): number {
  return Array.from(str).length
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function round3(value: number): number {
  return Number(value.toFixed(3))
}

function stripHtmlCommentsSimple(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "")
}

export function analyzeParagraphRhythm(text: string): ParagraphRhythmMetrics {
  const withoutFm = stripRecognizableFrontmatter(normalizeNewlines(text).replace(/^\ufeff/, ""))
  const cleaned = stripHtmlCommentsSimple(withoutFm)
  const lines = cleaned.split("\n").map((l) => l.trim())
  const paragraphs = lines.filter((l) => l.length > 0 && !l.startsWith("#") && !STRUCTURAL_DIVIDER_RE.test(l))

  const sentences: string[] = []
  const paraLengths: number[] = []
  const pureNarrLens: number[] = []
  const dlgParaLens: number[] = []
  let narrVisChars = 0
  let connHits = 0

  for (const para of paragraphs) {
    const plen = charLen(para.replace(/\s/g, ""))
    paraLengths.push(plen)
    if (HAS_QUOTE_RE.test(para)) {
      dlgParaLens.push(plen)
    } else {
      pureNarrLens.push(plen)
    }
    const stripped = para.replace(QUOTED_RE, "")
    for (const part of stripped.split(/[。！？!?…]+/)) {
      const compactPart = part.replace(/\s/g, "")
      if (compactPart) sentences.push(compactPart)
    }
    const vis = stripped.match(VIS_CHAR_RE)
    if (vis) narrVisChars += vis.length
    COLLOQUIAL_CONN_RE.lastIndex = 0
    while (COLLOQUIAL_CONN_RE.exec(stripped) !== null) connHits += 1
  }

  const shortCount = paraLengths.filter((len) => len < SHORT_PARAGRAPH_CHARS).length
  const over100Count = paraLengths.filter((len) => len > LONG_PARAGRAPH_CHARS).length
  const sentenceLens = sentences.map((s) => charLen(s))
  const totalSentences = sentences.length
  const actHits = sentences.filter((s) => BODY_ACTION_SENTENCE_RE.test(s)).length
  const thoughtHits = sentences.filter((s) => THOUGHT_CAUSAL_SENTENCE_RE.test(s)).length

  const shortRatio = paragraphs.length > 0 ? round3(shortCount / paragraphs.length) : null
  const dlgRatio = paragraphs.length > 0 ? round3(dlgParaLens.length / paragraphs.length) : null
  const actRatioRaw = totalSentences > 0 ? actHits / totalSentences : null
  const thoughtRatioRaw = totalSentences > 0 ? thoughtHits / totalSentences : null
  const pureNarrMedian = median(pureNarrLens)
  const dlgParaMedian = median(dlgParaLens)
  const narrConnPer1k = narrVisChars > 0 ? round3((connHits / narrVisChars) * 1000) : null
  const tcBaRatio =
    actRatioRaw !== null && thoughtRatioRaw !== null ? round3(thoughtRatioRaw / Math.max(actRatioRaw, 0.01)) : null

  const advisories: Array<{ code: string; message: string }> = []
  const cameraReportImbalance =
    totalSentences >= 15 &&
    narrVisChars >= 400 &&
    narrConnPer1k !== null &&
    thoughtRatioRaw !== null &&
    actRatioRaw !== null &&
    tcBaRatio !== null &&
    ((thoughtRatioRaw < 0.04 && actRatioRaw >= 0.15 && narrConnPer1k <= 7.0 && (pureNarrMedian === null || pureNarrMedian >= 26)) ||
      (actRatioRaw > 0.23 && tcBaRatio < 0.25 && narrConnPer1k <= 7.0))

  if (cameraReportImbalance) {
    advisories.push({
      code: "camera-report-telegraph",
      message: "叙述偏纯动作碎句，缺人物内心盘算与口语因果连接。",
    })
  }
  if (paragraphs.length >= 10 && shortRatio !== null && shortRatio < 0.16 && over100Count >= 3) {
    advisories.push({
      code: "dense-paragraphs",
      message: `竖屏短段占比偏低（${Math.round(shortRatio * 100)}%，含 ${over100Count} 段超 100 字），建议按镜头与对话断段。`,
    })
  } else if (paragraphs.length >= 15 && shortRatio !== null && shortRatio > 0.85 && (pureNarrMedian ?? 99) <= 12) {
    advisories.push({
      code: "over-fragmented",
      message: `短段占比过高（${Math.round(shortRatio * 100)}%），且纯叙述段中位仅 ${pureNarrMedian} 字，注意避免一行一句电报体。`,
    })
  }

  let verticalReadingRating: ParagraphRhythmMetrics["verticalReadingRating"] = "good"
  if (paragraphs.length < 3) {
    verticalReadingRating = "insufficient_data"
  } else if (cameraReportImbalance) {
    verticalReadingRating = "camera_report"
  } else if (shortRatio !== null && shortRatio < 0.16 && over100Count >= 3) {
    verticalReadingRating = "too_dense"
  } else if (shortRatio !== null && shortRatio > 0.85 && (pureNarrMedian ?? 99) <= 12) {
    verticalReadingRating = "too_fragmented"
  }

  return {
    paragraphs: paragraphs.length,
    shortParagraphs: shortCount,
    shortParagraphRatio: shortRatio,
    paragraphMedianChars: median(paraLengths),
    paragraphsOver100: over100Count,
    dialogueParagraphCount: dlgParaLens.length,
    dialogueParagraphRatio: dlgRatio,
    narrativeSentences: totalSentences,
    narrativeSentenceMedian: median(sentenceLens),
    pureNarrationMedian: pureNarrMedian,
    dialogueParagraphMedian: dlgParaMedian,
    bodyActionSentenceRatio: actRatioRaw !== null ? round3(actRatioRaw) : null,
    thoughtCausalSentenceRatio: thoughtRatioRaw !== null ? round3(thoughtRatioRaw) : null,
    colloquialConnectivesPer1k: narrConnPer1k,
    tcBaRatio,
    verticalReadingRating,
    advisories,
    humanReference: {
      shortParagraphRatio: 0.38,
      shortParagraphRange: [0.16, 0.62],
      narrativeSentenceMedian: 23,
      narrativeSentenceRange: [15, 35],
      bodyActionSentenceRatio: 0.12,
      thoughtCausalSentenceRatio: 0.15,
      narrConnPer1k: 8.2,
    },
  }
}

// --- Disk integrity check ---

function extractChapterNumberFromFilename(filePath: string): number | null {
  const base = path.basename(filePath)
  const m = /^第0*(\d+)章(?:[_\- 　].*)?\.md$/.exec(base)
  return m ? Number(m[1]) : null
}

function extractChapterNumberFromHeading(text: string): number | null {
  const lines = stripRecognizableFrontmatter(normalizeNewlines(text).replace(/^\ufeff/, "")).split("\n")
  for (const raw of lines.slice(0, 6)) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const m = /^(?:#{1,6}\s+)?第\s*0*(\d+)\s*章/.exec(trimmed)
    if (m) return Number(m[1])
    break
  }
  return null
}

export function checkDiskIntegrity(
  filePath: string,
  options: { expectedSha256?: string; expectedChapterNumber?: number } = {},
): DiskIntegrityResult {
  const resolved = path.resolve(filePath)
  const errors: string[] = []

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return {
      ok: false,
      filePath: resolved,
      exists: false,
      byteLength: 0,
      utf8Valid: false,
      nonEmpty: false,
      sha256: null,
      expectedSha256Matched: options.expectedSha256 ? false : null,
      filenameChapterNumber: extractChapterNumberFromFilename(resolved),
      headingChapterNumber: null,
      chapterNumberMatches: options.expectedChapterNumber !== undefined ? false : null,
      errors: [`章节文件不存在：${resolved}`],
    }
  }

  const rawBytes = fs.readFileSync(resolved)
  const sha256 = crypto.createHash("sha256").update(rawBytes).digest("hex")
  let utf8Valid = true
  let text = ""
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes)
  } catch (err) {
    utf8Valid = false
    errors.push(`UTF-8 编码损坏：${err instanceof Error ? err.message : String(err)}`)
  }

  const nonEmpty = rawBytes.byteLength > 0 && countVisibleChars(text) > 0
  if (!nonEmpty) {
    errors.push("章节正文为空（可见字数为 0）。")
  }

  let expectedSha256Matched: boolean | null = null
  if (options.expectedSha256) {
    expectedSha256Matched = sha256 === options.expectedSha256
    if (!expectedSha256Matched) {
      errors.push(`磁盘内容 SHA-256 漂移（期望 ${options.expectedSha256.slice(0, 12)}，实际 ${sha256.slice(0, 12)}）。`)
    }
  }

  const filenameChapterNumber = extractChapterNumberFromFilename(resolved)
  const headingChapterNumber = utf8Valid ? extractChapterNumberFromHeading(text) : null
  let chapterNumberMatches: boolean | null = null
  if (options.expectedChapterNumber !== undefined) {
    const fileOk = filenameChapterNumber === null || filenameChapterNumber === options.expectedChapterNumber
    const headingOk = headingChapterNumber === null || headingChapterNumber === options.expectedChapterNumber
    chapterNumberMatches = fileOk && headingOk
    if (!chapterNumberMatches) {
      errors.push(
        `章号不一致：期望第 ${options.expectedChapterNumber} 章，文件名=${filenameChapterNumber ?? "无"}，标题=${headingChapterNumber ?? "无"}。`,
      )
    }
  } else if (filenameChapterNumber !== null && headingChapterNumber !== null) {
    chapterNumberMatches = filenameChapterNumber === headingChapterNumber
    if (!chapterNumberMatches) {
      errors.push(`文件名章号（第 ${filenameChapterNumber} 章）与正文标题章号（第 ${headingChapterNumber} 章）不一致。`)
    }
  }

  return {
    ok: errors.length === 0,
    filePath: resolved,
    exists: true,
    byteLength: rawBytes.byteLength,
    utf8Valid,
    nonEmpty,
    sha256,
    expectedSha256Matched,
    filenameChapterNumber,
    headingChapterNumber,
    chapterNumberMatches,
    errors,
  }
}

// --- Unified Chapter Check ---

export function checkChapterText(
  text: string,
  options: ChapterCheckOptions = {},
  diskIntegrity: DiskIntegrityResult | null = null,
  punctuationFixed = false,
): ChapterCheckReport {
  const platform = normalizePlatform(options.platform)
  const mode: AiPatternMode =
    options.mode ?? options.format ?? (platform ? PLATFORM_WORDCOUNT_BANDS[platform].format : inferAiPatternMode(text))
  const whitelist = options.whitelist ?? []

  const wordcount = evaluateWordcount(text, {
    platform: platform ?? undefined,
    target: options.target,
    authorRange: options.authorRange,
  })
  const punct = checkAndNormalizePunctuation(text, {
    quoteMode: options.quoteMode ?? "keep",
    whitelist,
  })
  const duplicateHeadings = detectDuplicateHeadings(text)
  const rhythm = analyzeParagraphRhythm(text)
  const includeAiPatterns = options.includeAiPatterns ?? true
  const aiPatterns = includeAiPatterns
    ? detectAiPatterns(text, {
        mode,
        whitelist,
        respectSkip: options.respectSkip ?? true,
        includeDegeneration: true,
      })
    : null

  const blockingIssues: ChapterCheckReport["blockingIssues"] = []
  const reviewRequiredItems: ChapterCheckReport["reviewRequiredItems"] = []
  const advisories: ChapterCheckReport["advisories"] = []

  if (diskIntegrity && !diskIntegrity.ok) {
    for (const msg of diskIntegrity.errors) {
      blockingIssues.push({ source: "disk-integrity", type: "DISK_INTEGRITY_ERROR", message: msg })
    }
  }

  for (const p of punct.findings) {
    blockingIssues.push({
      source: "punctuation",
      type: p.type,
      line: p.line,
      message: p.message,
    })
  }

  for (const dup of duplicateHeadings) {
    blockingIssues.push({
      source: "heading",
      type: dup.type,
      line: dup.line,
      message: dup.message,
    })
  }

  if (aiPatterns) {
    for (const f of aiPatterns.findings) {
      if (f.severity === "blocking") {
        blockingIssues.push({ source: "ai-patterns", type: f.type, line: f.line, message: f.message })
      } else if (f.severity === "review_required") {
        reviewRequiredItems.push({
          source: "ai-patterns",
          type: f.type,
          line: f.line,
          message: f.message,
          excerpt: f.excerpt,
        })
      } else {
        advisories.push({ source: "ai-patterns", type: f.type, line: f.line, message: f.message })
      }
    }
  }

  for (const adv of rhythm.advisories) {
    advisories.push({ source: "rhythm", type: adv.code, message: adv.message })
  }

  let status: ChapterCheckStatus
  if (wordcount.status === "invalid") {
    status = "invalid"
  } else if (blockingIssues.length > 0) {
    status = "blocked"
  } else if (reviewRequiredItems.length > 0) {
    status = "review_required"
  } else if (wordcount.status === "internal_pass" || wordcount.status === "borderline") {
    status = "ready"
  } else {
    status = "needs_decision"
  }

  let availableActions: string[] = []
  if (status === "ready") {
    availableActions = ["commit"]
  } else if (status === "review_required") {
    availableActions =
      wordcount.status === "over"
        ? ["compress-once", "accept-current-length", "revise", "commit-with-ack"]
        : ["revise", "commit-with-ack"]
  } else if (status === "needs_decision") {
    availableActions =
      wordcount.status === "over"
        ? ["compress-once", "accept-current-length", "revise-outline-or-target"]
        : ["accept-current-length", "revise-outline-or-target"]
  } else if (status === "blocked" && punct.findings.length > 0) {
    availableActions = ["fix-punctuation", "revise"]
  }

  const chapterNumber =
    options.expectedChapterNumber ??
    diskIntegrity?.filenameChapterNumber ??
    diskIntegrity?.headingChapterNumber ??
    extractChapterNumberFromHeading(text)

  return {
    status,
    chapterNumber,
    platform,
    mode,
    wordcount,
    punctuation: {
      passed: punct.findings.length === 0,
      fixed: punctuationFixed,
      findings: punct.findings,
    },
    duplicateHeadings,
    rhythm,
    aiPatterns,
    diskIntegrity,
    blockingIssues,
    reviewRequiredItems,
    advisories,
    availableActions,
  }
}

export function checkChapterFile(filePath: string, options: ChapterCheckOptions = {}): ChapterCheckReport {
  const resolved = path.resolve(filePath)
  const whitelist = options.whitelist ?? loadStyleWhitelist(resolved)
  let integrity = checkDiskIntegrity(resolved, {
    expectedSha256: options.expectedSha256,
    expectedChapterNumber: options.expectedChapterNumber,
  })

  if (!integrity.exists || !integrity.utf8Valid) {
    return checkChapterText("", { ...options, whitelist }, integrity, false)
  }

  let text = fs.readFileSync(resolved, "utf-8")
  let punctuationFixed = false

  if (options.fixPunctuation) {
    const normalized = checkAndNormalizePunctuation(text, {
      quoteMode: options.quoteMode ?? "keep",
      whitelist,
    })
    if (normalized.changed) {
      fs.writeFileSync(resolved, normalized.output, "utf-8")
      text = normalized.output
      punctuationFixed = true
      integrity = checkDiskIntegrity(resolved, {
        expectedChapterNumber: options.expectedChapterNumber,
      })
    }
  }

  const resolvedMode: AiPatternMode | undefined =
    options.mode ??
    options.format ??
    (normalizePlatform(options.platform) ? undefined : inferAiPatternMode(text, resolved))

  return checkChapterText(
    text,
    { ...options, ...(resolvedMode ? { mode: resolvedMode } : {}), whitelist },
    integrity,
    punctuationFixed,
  )
}

export function formatChapterCheckPlain(report: ChapterCheckReport): string {
  const chLabel = report.chapterNumber !== null ? `第 ${report.chapterNumber} 章` : "本章"
  const verdictMap: Record<ChapterCheckStatus, string> = {
    ready: `${chLabel}检查通过，可以提交。`,
    review_required: `${chLabel}没有硬伤，但有 ${report.reviewRequiredItems.length} 处风格项建议复核。`,
    needs_decision: `${chLabel}没有必须改的硬伤，但字数超出/不足目标范围，请作者确认。`,
    blocked: `${chLabel}有 ${report.blockingIssues.length} 项硬阻断问题，需修改后再查。`,
    invalid: `${chLabel}正文为空或无法读取，请先落盘正文再查。`,
  }

  const lines: string[] = [
    verdictMap[report.status] + (report.punctuation.fixed ? "（标点已自动规范化）" : ""),
    `字数：${report.wordcount.actual} 字（目标 ${report.wordcount.target} 字${report.platform ? `，平台：${report.platform}` : ""}${report.wordcount.userBand ? `，允许区间 ${report.wordcount.userBand.min}–${report.wordcount.userBand.max}` : ""}）`,
  ]

  if (report.rhythm.shortParagraphRatio !== null) {
    lines.push(
      `竖屏节奏：共 ${report.rhythm.paragraphs} 段，短段占比 ${Math.round(report.rhythm.shortParagraphRatio * 100)}%（参照 16%–62%），叙述句中位 ${report.rhythm.narrativeSentenceMedian ?? "-"} 字（评级：${report.rhythm.verticalReadingRating}）`,
    )
  }

  if (report.blockingIssues.length > 0) {
    lines.push("阻断问题：")
    for (const item of report.blockingIssues.slice(0, 8)) {
      lines.push(`- [${item.source}:${item.type}]${item.line ? ` 第 ${item.line} 行` : ""} ${item.message}`)
    }
  }

  if (report.reviewRequiredItems.length > 0) {
    lines.push("重点复核：")
    for (const item of report.reviewRequiredItems.slice(0, 8)) {
      lines.push(
        `- [${item.type}]${item.line ? ` 第 ${item.line} 行` : ""}${item.excerpt ? `「${item.excerpt}」` : ""}：${item.message}`,
      )
    }
  }

  return `${lines.join("\n")}\n`
}
