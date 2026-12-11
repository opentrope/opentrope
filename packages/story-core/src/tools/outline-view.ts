/**
 * @opentrope/story-core — Deterministic Volume Outline Segmented Reader
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * TypeScript replacement for oh-story's `outline_view.js`:
 * enforces segmented volume-outline reading (`--chapter`, `--unit`, `--contract`,
 * `--toc`, `--check --strict`) so writing/planning agents never load giant
 * multi-hundred-chapter volume outlines wholesale into context.
 */

import * as fs from "node:fs"

export type OutlineScopeKind = "卷级常任" | "单元级"
export type OutlineSectionStatus = "在用" | "已退役"

export interface OutlineSection {
  index: number
  level: number
  title: string
  startLine: number // 1-based inclusive
  endLine: number // 1-based inclusive
  scope: string | null
  kind: OutlineScopeKind | null
  unit: string | null
  status: OutlineSectionStatus
  lines: string[]
  inline: boolean
  inherited: boolean
  charCount: number
}

export interface ParsedVolumeOutline {
  lines: string[]
  preamble: string[]
  sections: OutlineSection[]
}

export interface OutlineTocEntry {
  index: number
  startLine: number
  kind: OutlineScopeKind | null
  unit: string | null
  status: OutlineSectionStatus
  title: string
  charCount: number
  chapterRange: [number, number] | null
}

export interface OutlineCheckIssue {
  code: "E1" | "E2" | "E3" | "W2"
  severity: "error" | "warning"
  line: number
  title: string
  message: string
}

export interface OutlineCheckResult {
  valid: boolean
  strict: boolean
  sectionCount: number
  problems: OutlineCheckIssue[]
  warnings: OutlineCheckIssue[]
  summary: string
}

export interface OutlineViewOptions {
  mode: "toc" | "unit" | "chapter" | "contract" | "check"
  unit?: string
  chapter?: number
  includeHistory?: boolean
  strict?: boolean
}

export interface OutlineViewResult {
  ok: boolean
  exitCode: 0 | 1 | 2
  mode: OutlineViewOptions["mode"]
  resolvedUnit?: string | null
  chapterRange?: [number, number] | null
  content: string
  notes: string[]
  error?: string
  toc?: OutlineTocEntry[]
  check?: OutlineCheckResult
  includedSectionCount?: number
  totalSectionCount: number
}

const HEADING_RE = /^(#{2,4})\s+(.*\S)\s*$/
const SCOPE_RE = /^>\s*作用域[：:]\s*(.+?)\s*$/
const TRAILING_RE = /^(.*?)\s*<!--\s*(.*?)\s*-->\s*$/
const RETIRED_LINE_RE = /^\s*(?:[-*]\s*)?⊘|^\s*\|\s*⊘/
const UNIT_IN_TITLE_RE = /(?<![A-Za-z0-9_-])([LD]\d+-\d+|U\d+)(?![A-Za-z0-9_-])/
const PLAIN_UNIT_TITLE_RE = /^(第[一二三四五六七八九十百\d]+段)(?:[：:\s（(]|$)/
const CH_RANGE_RE = /章节范围[：:]\s*第\s*(\d+)\s*[-–—~～至]\s*第?\s*(\d+)\s*章/
const TITLE_CH_RANGE_RE = /[（(]\s*第?\s*(\d+)\s*[-–—~～至]\s*第?\s*(\d+)\s*章\s*[）)]/
const ARC_ROW_RE = /^\|\s*第?\s*(\d+)\s*章?\s*\|/
const UNIT_ID_RE = /(?<![A-Za-z0-9_-])([A-Za-z]\d+-\d+|U\d+)(?![A-Za-z0-9_-])/
const EXACT_UNIT_ID_RE = /^(?:[A-Za-z]\d+-\d+|U\d+)$/

export const CHAPTER_UNIT_FIELD_NAMES = ["属于哪段剧情", "单元ID/位置"] as const

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function normalizeText(text: string): string {
  return String(text).replace(/^\ufeff/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n")
}

function classifySection(section: OutlineSection): void {
  if (!section.scope) return
  const parts = section.scope.split(/[｜|]/).map((part) => part.trim())
  const head = parts[0] ?? ""

  if (head === "卷级常任" || head === "全卷") {
    section.kind = "卷级常任"
  } else if (/^单元级(?:\s+[A-Za-z][\w-]*)?$/.test(head)) {
    section.kind = "单元级"
    const found = /^单元级\s+([A-Za-z][\w-]*)$/.exec(head)
    if (found) {
      section.unit = found[1]!
    }
  } else if (section.inline && EXACT_UNIT_ID_RE.test(head)) {
    section.kind = "单元级"
    section.unit = head
  }

  if (parts.some((part) => part.includes("已退役"))) {
    section.status = "已退役"
  }
}

export function isUnitCard(section: OutlineSection): boolean {
  if (section.kind !== "单元级" || section.inherited) return false
  return (
    section.title.includes("剧情单元") ||
    section.title.includes("段剧情") ||
    PLAIN_UNIT_TITLE_RE.test(section.title) ||
    section.lines.some((line) => CH_RANGE_RE.test(line)) ||
    TITLE_CH_RANGE_RE.test(section.title)
  )
}

export function extractOutlineField(text: string, fieldNames: readonly string[]): string | null {
  const src = normalizeText(text)
  for (const name of fieldNames) {
    const pattern = new RegExp(
      `^[ \\t>]*[-*+][ \\t]*\\*{0,2}${escapeRegExp(name)}\\*{0,2}[ \\t]*[：:][ \\t]*(.*)$`,
      "m",
    )
    const match = pattern.exec(src)
    if (match) return match[1]!.trim()
  }
  return null
}

export function extractUnitIdFromChapterOutline(outlineText: string): string | null {
  const value = extractOutlineField(outlineText, CHAPTER_UNIT_FIELD_NAMES)
  if (!value) return null
  const found = UNIT_ID_RE.exec(value)
  return found ? found[1]! : null
}

export function parseVolumeOutline(text: string): ParsedVolumeOutline {
  const normalized = normalizeText(text)
  const lines = normalized.split("\n")
  const rawSections: Array<{ level: number; title: string; startIdx: number; endIdx: number }> = []

  let fence: string | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (marker) {
      const value = marker[1]!
      if (fence === null) {
        fence = value
      } else if (value[0] === fence[0] && value.length >= fence.length) {
        fence = null
      }
      continue
    }
    if (fence !== null) continue

    const match = HEADING_RE.exec(line)
    if (match) {
      if (rawSections.length > 0) {
        rawSections[rawSections.length - 1]!.endIdx = i
      }
      rawSections.push({
        level: match[1]!.length,
        title: match[2]!,
        startIdx: i,
        endIdx: lines.length,
      })
    }
  }

  const sections: OutlineSection[] = rawSections.map((raw, idx) => {
    const sectionLines = lines.slice(raw.startIdx, raw.endIdx)
    const section: OutlineSection = {
      index: idx + 1,
      level: raw.level,
      title: raw.title,
      startLine: raw.startIdx + 1,
      endLine: raw.endIdx,
      scope: null,
      kind: null,
      unit: null,
      status: "在用",
      lines: sectionLines,
      inline: false,
      inherited: false,
      charCount: sectionLines.reduce((acc, line) => acc + line.length + 1, 0),
    }

    const trailing = TRAILING_RE.exec(section.title)
    if (trailing && trailing[2]) {
      section.title = trailing[1]!.trim() || section.title
      section.scope = trailing[2]!.trim()
      section.inline = true
    } else {
      for (const candidate of section.lines.slice(1)) {
        if (!candidate.trim()) continue
        const scopeMatch = SCOPE_RE.exec(candidate)
        if (scopeMatch) {
          section.scope = scopeMatch[1]!.trim()
        }
        break
      }
    }

    if (section.scope) {
      classifySection(section)
    }

    if (section.unit === null) {
      const found = /剧情单元\s+([A-Za-z][\w-]*)/.exec(section.title) ?? UNIT_IN_TITLE_RE.exec(section.title)
      if (found) {
        section.unit = found[1]!
      }
    }

    if (section.unit === null && section.scope === null) {
      for (const line of section.lines.slice(1)) {
        const field = /^\s*[-*+]\s*单元ID\s*[：:]\s*([A-Za-z][\w-]*)\s*$/.exec(line.replace(/\*\*/g, ""))
        if (field) {
          section.unit = field[1]!
          break
        }
      }
    }

    if (section.unit === null && section.scope === null) {
      const plainMatch = PLAIN_UNIT_TITLE_RE.exec(section.title)
      if (
        plainMatch &&
        (TITLE_CH_RANGE_RE.test(section.title) || section.lines.some((line) => CH_RANGE_RE.test(line)))
      ) {
        section.unit = plainMatch[1]!
        section.kind = "单元级"
      }
    }

    return section
  })

  // Inherit scope/unit from parent heading when nested inside an inline unit section
  const stack: OutlineSection[] = []
  for (const section of sections) {
    while (stack.length > 0 && stack[stack.length - 1]!.level >= section.level) {
      stack.pop()
    }
    const parent = stack.length > 0 ? stack[stack.length - 1]! : null
    if (section.scope === null && parent !== null && parent.inline && parent.kind === "单元级" && parent.unit) {
      section.scope = parent.scope
      section.kind = parent.kind
      section.unit = parent.unit
      section.status = parent.status
      section.inline = true
      section.inherited = true
    }
    stack.push(section)
  }

  // If inline annotations are used anywhere in the file, untagged non-unit sections default to 全卷
  if (sections.some((s) => s.inline)) {
    for (const section of sections) {
      if (section.scope === null && section.unit === null) {
        section.scope = "全卷"
        section.inline = true
        classifySection(section)
      }
    }
  }

  const preamble = rawSections.length > 0 ? lines.slice(0, rawSections[0]!.startIdx) : [...lines]
  return { lines, preamble, sections }
}

export function extractSectionChapterRange(section: OutlineSection): [number, number] | null {
  for (const line of section.lines) {
    const found = CH_RANGE_RE.exec(line)
    if (found) {
      return [Number(found[1]), Number(found[2])]
    }
  }
  const titleRange = TITLE_CH_RANGE_RE.exec(section.title)
  if (titleRange) {
    return [Number(titleRange[1]), Number(titleRange[2])]
  }
  return null
}

export function findUnitForChapter(sections: readonly OutlineSection[], chapter: number): string | null {
  for (const section of sections) {
    if (section.status === "已退役" || !section.unit || !isUnitCard(section)) continue
    const range = extractSectionChapterRange(section)
    if (range && range[0] <= chapter && chapter <= range[1]) {
      return section.unit
    }
  }
  return null
}

export function findUnitChapterRange(sections: readonly OutlineSection[], unit: string): [number, number] | null {
  for (const section of sections) {
    if (section.unit === unit && isUnitCard(section)) {
      const range = extractSectionChapterRange(section)
      if (range) return range
    }
  }
  return null
}

export function chapterUnitInVolume(volumeText: string, chapter: number): string | null {
  const parsed = parseVolumeOutline(volumeText)
  return findUnitForChapter(parsed.sections, chapter)
}

function stripRetiredLines(blockLines: readonly string[], keepHistory: boolean): string[] {
  return keepHistory ? [...blockLines] : blockLines.filter((line) => !RETIRED_LINE_RE.test(line))
}

function sliceArcSection(section: OutlineSection, span: [number, number] | null): string[] {
  if (!span) return section.lines
  const [low, high] = span
  return section.lines.filter((line) => {
    const row = ARC_ROW_RE.exec(line)
    if (!row) return true
    const ch = Number(row[1])
    return low <= ch && ch <= high
  })
}

function rstrip(str: string): string {
  return str.replace(/\s+$/, "")
}

function padRight(value: string | number, width: number): string {
  const s = String(value)
  return s.length >= width ? s : s + " ".repeat(width - s.length)
}

export function getOutlineToc(parsed: ParsedVolumeOutline): OutlineTocEntry[] {
  return parsed.sections.map((section) => ({
    index: section.index,
    startLine: section.startLine,
    kind: section.kind,
    unit: section.unit,
    status: section.status,
    title: section.title,
    charCount: section.charCount,
    chapterRange: isUnitCard(section) ? extractSectionChapterRange(section) : null,
  }))
}

export function formatOutlineToc(entries: readonly OutlineTocEntry[]): string {
  const lines: string[] = [
    `${padRight("#", 3)} ${padRight("行", 6)} ${padRight("作用域", 9)} ${padRight("单元", 8)} ${padRight("段", 46)} 字符`,
  ]
  for (const entry of entries) {
    const unitLabel = (entry.unit ?? "-") + (entry.status === "已退役" ? "(退)" : "")
    lines.push(
      `${padRight(entry.index, 3)} ${padRight(entry.startLine, 6)} ${padRight(entry.kind ?? "**未声明**", 9)} ${padRight(unitLabel, 8)} ${padRight(entry.title.slice(0, 44), 46)} ${entry.charCount}`,
    )
  }
  return `${lines.join("\n")}\n`
}

export function checkVolumeOutline(
  parsed: ParsedVolumeOutline,
  options?: { strict?: boolean },
): OutlineCheckResult {
  const strict = options?.strict ?? false
  const problems: OutlineCheckIssue[] = []
  const warnings: OutlineCheckIssue[] = []

  for (const section of parsed.sections) {
    if (section.scope === null) {
      const issue: OutlineCheckIssue = {
        code: strict ? "E1" : "W2",
        severity: strict ? "error" : "warning",
        line: section.startLine,
        title: section.title.slice(0, 36),
        message: "标题没标是全卷还是哪段剧情：标题末尾加 <!-- 全卷 --> 或 <!-- 单元编号 -->；旧段保守纳入",
      }
      if (strict) {
        problems.push(issue)
      } else {
        warnings.push(issue)
      }
      continue
    }

    if (section.kind === null) {
      problems.push({
        code: "E2",
        severity: "error",
        line: section.startLine,
        title: section.title.slice(0, 36),
        message: `标题注释不认识：${section.scope}（只认 全卷 / 单元编号）`,
      })
    }

    if (section.kind === "单元级" && section.unit === null) {
      problems.push({
        code: "E3",
        severity: "error",
        line: section.startLine,
        title: section.title.slice(0, 36),
        message: "剧情段没写单元编号",
      })
    }
  }

  const reportLines: string[] = []
  for (const issue of [...problems, ...warnings]) {
    reportLines.push(`${issue.code} 第${issue.line}行「${issue.title}」 ${issue.message}`)
  }
  reportLines.push("---")
  reportLines.push(
    `段 ${parsed.sections.length} ／ 问题 ${problems.length} ／ 告警 ${warnings.length}（告警不阻断，逐条人工判断）`,
  )

  return {
    valid: problems.length === 0,
    strict,
    sectionCount: parsed.sections.length,
    problems,
    warnings,
    summary: `${reportLines.join("\n")}\n`,
  }
}

function renderSelectedView(
  parsed: ParsedVolumeOutline,
  chosen: Set<OutlineSection>,
  span: [number, number] | null,
  includeHistory: boolean,
): string {
  const chunks: string[] = []
  const preambleText = rstrip(stripRetiredLines(parsed.preamble, includeHistory).join("\n"))
  if (preambleText.trim().length > 0) {
    chunks.push(preambleText)
  }

  for (const section of parsed.sections) {
    if (!chosen.has(section)) continue
    const body =
      section.title.includes("情绪弧线") || section.title.includes("排班")
        ? sliceArcSection(section, span)
        : section.lines
    chunks.push(rstrip(stripRetiredLines(body, includeHistory).join("\n")))
  }

  return `${chunks.join("\n\n")}\n`
}

export function viewVolumeOutline(text: string, options: OutlineViewOptions): OutlineViewResult {
  const parsed = parseVolumeOutline(text)
  const totalSectionCount = parsed.sections.length

  if (totalSectionCount === 0) {
    return {
      ok: false,
      exitCode: 2,
      mode: options.mode,
      content: "",
      notes: [],
      error: "卷纲里没有 ## 段，路径或格式不正确。",
      totalSectionCount: 0,
    }
  }

  if (options.mode === "toc") {
    const toc = getOutlineToc(parsed)
    return {
      ok: true,
      exitCode: 0,
      mode: "toc",
      content: formatOutlineToc(toc),
      notes: [],
      toc,
      includedSectionCount: totalSectionCount,
      totalSectionCount,
    }
  }

  if (options.mode === "check") {
    const check = checkVolumeOutline(parsed, { strict: options.strict })
    return {
      ok: check.valid,
      exitCode: check.valid ? 0 : 1,
      mode: "check",
      content: check.summary,
      notes: [],
      check,
      totalSectionCount,
    }
  }

  const invalid = parsed.sections.filter(
    (s) => s.scope !== null && (s.kind === null || (s.kind !== "卷级常任" && s.unit === null)),
  )
  if (invalid.length > 0) {
    return {
      ok: false,
      exitCode: 1,
      mode: options.mode,
      content: "",
      notes: [],
      error: "标题注释（或旧的作用域行）写得不对，请先运行 --check 修正。",
      totalSectionCount,
    }
  }

  const includeHistory = options.includeHistory ?? false
  const active = parsed.sections.filter((s) => includeHistory || s.status !== "已退役")
  const permanent = active.filter((s) => s.kind === "卷级常任")
  const undeclared = active.filter((s) => s.scope === null)
  const notes: string[] = []
  if (undeclared.length > 0) {
    notes.push(`${undeclared.length} 段没标全卷或单元编号，已保守纳入；用 --check 查看`)
  }

  if (options.mode === "contract") {
    const chosen = new Set<OutlineSection>([...permanent, ...undeclared])
    return {
      ok: true,
      exitCode: 0,
      mode: "contract",
      content: renderSelectedView(parsed, chosen, null, includeHistory),
      notes,
      includedSectionCount: chosen.size,
      totalSectionCount,
    }
  }

  let targetUnit = options.unit ?? null
  if (options.mode === "chapter") {
    if (!Number.isInteger(options.chapter) || (options.chapter ?? 0) < 1) {
      return {
        ok: false,
        exitCode: 2,
        mode: "chapter",
        content: "",
        notes,
        error: `无效章号：${String(options.chapter)}`,
        totalSectionCount,
      }
    }
    targetUnit = findUnitForChapter(active, options.chapter!)
    if (!targetUnit) {
      return {
        ok: false,
        exitCode: 1,
        mode: "chapter",
        resolvedUnit: null,
        content: "",
        notes,
        error: `卷纲里没有哪段剧情的章节范围覆盖第 ${options.chapter} 章 —— 不静默降级。核对剧情段的「章节范围」，或先补卷纲。`,
        totalSectionCount,
      }
    }
    notes.push(`第 ${options.chapter} 章属于剧情段 ${targetUnit}`)
  }

  if (!targetUnit) {
    return {
      ok: false,
      exitCode: 2,
      mode: options.mode,
      content: "",
      notes,
      error: "必须提供有效的单元编号（--unit）或章号（--chapter）。",
      totalSectionCount,
    }
  }

  const owned = active.filter((s) => s.unit === targetUnit)
  if (owned.length === 0) {
    return {
      ok: false,
      exitCode: 1,
      mode: options.mode,
      resolvedUnit: targetUnit,
      content: "",
      notes,
      error: `找不到单元 ${targetUnit} —— 不静默降级。核对单元编号，或先补卷纲。`,
      totalSectionCount,
    }
  }

  const live = owned.filter((s) => s.kind === "单元级")
  const span = findUnitChapterRange(active, targetUnit)
  const chosen = new Set<OutlineSection>([...permanent, ...live, ...undeclared])

  return {
    ok: true,
    exitCode: 0,
    mode: options.mode,
    resolvedUnit: targetUnit,
    chapterRange: span,
    content: renderSelectedView(parsed, chosen, span, includeHistory),
    notes,
    includedSectionCount: chosen.size,
    totalSectionCount,
  }
}

export function readOutlineUtf8Strict(filePath: string): string {
  const raw = fs.readFileSync(filePath)
  const decoder = new TextDecoder("utf-8", { fatal: true })
  return normalizeText(decoder.decode(raw))
}

export function viewVolumeOutlineFile(filePath: string, options: OutlineViewOptions): OutlineViewResult {
  let text: string
  try {
    text = readOutlineUtf8Strict(filePath)
  } catch (err) {
    return {
      ok: false,
      exitCode: 2,
      mode: options.mode,
      content: "",
      notes: [],
      error: `无法读取卷纲：${err instanceof Error ? err.message : String(err)}`,
      totalSectionCount: 0,
    }
  }
  return viewVolumeOutline(text, options)
}

export interface ParsedOutlineCliArgs {
  filePath: string
  options: OutlineViewOptions
}

export function parseOutlineViewArgs(argv: string[]): ParsedOutlineCliArgs {
  let filePath: string | null = null
  let mode: OutlineViewOptions["mode"] | null = null
  let unit: string | undefined
  let chapter: number | undefined
  let includeHistory = false
  let strict = false

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!
    if (token === "--toc") {
      mode = "toc"
    } else if (token === "--contract") {
      mode = "contract"
    } else if (token === "--check") {
      mode = "check"
    } else if (token === "--history") {
      includeHistory = true
    } else if (token === "--strict") {
      strict = true
    } else if (token === "--unit") {
      const value = argv[i + 1]
      if (!value) throw new Error("--unit requires a value")
      unit = value
      mode = "unit"
      i += 1
    } else if (token.startsWith("--unit=")) {
      unit = token.slice("--unit=".length)
      mode = "unit"
    } else if (token === "--chapter") {
      const raw = argv[i + 1]
      if (!raw || !/^\d+$/.test(raw)) throw new Error(`invalid --chapter value: ${String(raw)}`)
      chapter = Number(raw)
      mode = "chapter"
      i += 1
    } else if (token.startsWith("--chapter=")) {
      const raw = token.slice("--chapter=".length)
      if (!/^\d+$/.test(raw)) throw new Error(`invalid --chapter value: ${raw}`)
      chapter = Number(raw)
      mode = "chapter"
    } else if (token.startsWith("-")) {
      throw new Error(`unrecognized argument: ${token}`)
    } else if (filePath === null) {
      filePath = token
    } else {
      throw new Error(`unexpected positional argument: ${token}`)
    }
  }

  if (!filePath) {
    throw new Error("missing volume outline path")
  }
  if (!mode) {
    throw new Error("specify one of --toc, --unit <ID>, --chapter <N>, --contract, or --check")
  }

  return {
    filePath,
    options: { mode, unit, chapter, includeHistory, strict },
  }
}

export function executeOutlineViewArgs(argv: string[]): OutlineViewResult {
  const parsed = parseOutlineViewArgs(argv)
  return viewVolumeOutlineFile(parsed.filePath, parsed.options)
}
