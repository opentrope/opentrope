import type {
  LocaleDto,
  ManuscriptDiagnosticDto,
  ManuscriptDiagnosticSeverityDto,
  ManuscriptStatsDto,
  SaveManuscriptFileConflictResponse,
  StoryTreeEntryDto,
} from "@opencode/client/opentrope"

const CJK_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g

const EN_WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z0-9]+)*/g

export interface ManuscriptFileOption {
  readonly relativePath: string
  readonly title: string
  readonly group: "chapter" | "outline"
  readonly charCount?: number
}

export interface ChapterConflictState {
  readonly diskContent: string
  readonly diskSha256: string
  readonly diskMtimeMs: number
  readonly reason: "external" | "save_conflict"
}

export interface ChapterDraftEntry {
  readonly relativePath: string
  readonly content: string
  readonly savedContent: string
  readonly baseSha256: string
  readonly dirty: boolean
  readonly conflict?: ChapterConflictState
}

export interface LineSelectionRange {
  readonly start: number
  readonly end: number
  readonly line: number
}

export interface ExternalDiskSyncOutcome {
  readonly buffer: ChapterDraftEntry
  readonly action: "unchanged" | "reloaded" | "conflict"
}

export interface GroupedManuscriptDiagnostics {
  readonly aiPatterns: readonly ManuscriptDiagnosticDto[]
  readonly chapterCheck: readonly ManuscriptDiagnosticDto[]
}

/** Matches backend `computeManuscriptStats` in `packages/core/src/opentrope/manuscript-editor.ts`. */
export function computeLiveManuscriptStats(content: string): ManuscriptStatsDto {
  const normalized = content.replace(/\r\n/g, "\n")
  const cjkMatches = normalized.match(CJK_CHAR_RE)
  const enMatches = normalized.match(EN_WORD_RE)
  const totalChars = normalized.replace(/\s+/g, "").length
  const lineCount = normalized.length === 0 ? 0 : normalized.split("\n").length

  return {
    cjkChars: cjkMatches ? cjkMatches.length : 0,
    enWords: enMatches ? enMatches.length : 0,
    totalChars,
    lineCount,
  }
}

export function isChapterFilePath(relativePath: string): boolean {
  const normalized = relativePath.trim().replaceAll("\\", "/")

  if (normalized === "正文.md") return true

  return normalized.startsWith("正文/") && normalized.toLowerCase().endsWith(".md")
}

export function isOutlineFilePath(relativePath: string): boolean {
  const normalized = relativePath.trim().replaceAll("\\", "/")

  if (normalized === "小节大纲.md") return true

  return normalized.startsWith("大纲/") && normalized.toLowerCase().endsWith(".md")
}

export function isManuscriptEditablePath(relativePath: string): boolean {
  return isChapterFilePath(relativePath) || isOutlineFilePath(relativePath)
}

export function isCardAssetPath(relativePath: string): boolean {
  return relativePath.trim().toLowerCase().endsWith(".card.json")
}

export function isLorebookAssetPath(relativePath: string): boolean {
  return relativePath.trim().toLowerCase().endsWith(".lorebook.json")
}

export function draftCacheKey(dir: string, relativePath: string): string {
  return `${dir}::${relativePath.trim().replaceAll("\\", "/")}`
}

export function collectEditableManuscriptFiles(roots: readonly StoryTreeEntryDto[]): readonly ManuscriptFileOption[] {
  const results: ManuscriptFileOption[] = []

  const walk = (entries: readonly StoryTreeEntryDto[]) => {
    for (const entry of entries) {
      if (entry.kind === "directory") {
        if (entry.children) walk(entry.children)
        continue
      }

      if (isChapterFilePath(entry.relativePath)) {
        results.push({
          relativePath: entry.relativePath,
          title: entry.title || entry.name,
          group: "chapter",
          charCount: entry.charCount,
        })
        continue
      }

      if (isOutlineFilePath(entry.relativePath)) {
        results.push({
          relativePath: entry.relativePath,
          title: entry.title || entry.name,
          group: "outline",
          charCount: entry.charCount,
        })
      }
    }
  }

  walk(roots)

  return results
}

export function createLoadedBuffer(relativePath: string, content: string, sha256: string): ChapterDraftEntry {
  return {
    relativePath,
    content,
    savedContent: content,
    baseSha256: sha256,
    dirty: false,
  }
}

export function applyLocalEdit(buffer: ChapterDraftEntry, nextContent: string): ChapterDraftEntry {
  return {
    relativePath: buffer.relativePath,
    content: nextContent,
    savedContent: buffer.savedContent,
    baseSha256: buffer.baseSha256,
    dirty: nextContent !== buffer.savedContent,
    conflict: buffer.conflict,
  }
}

export function applySaveSuccess(
  buffer: ChapterDraftEntry,
  saved: { readonly content: string; readonly sha256: string },
): ChapterDraftEntry {
  return {
    relativePath: buffer.relativePath,
    content: buffer.content,
    savedContent: saved.content,
    baseSha256: saved.sha256,
    dirty: buffer.content !== saved.content,
  }
}

export function applySaveConflict(
  buffer: ChapterDraftEntry,
  conflict: Pick<SaveManuscriptFileConflictResponse, "currentSha256" | "currentMtimeMs" | "diskContent">,
): ChapterDraftEntry {
  return {
    relativePath: buffer.relativePath,
    content: buffer.content,
    savedContent: buffer.savedContent,
    baseSha256: buffer.baseSha256,
    dirty: true,
    conflict: {
      diskContent: conflict.diskContent,
      diskSha256: conflict.currentSha256,
      diskMtimeMs: conflict.currentMtimeMs,
      reason: "save_conflict",
    },
  }
}

export function applyExternalDiskChange(
  buffer: ChapterDraftEntry,
  incoming: { readonly content: string; readonly sha256: string; readonly mtimeMs: number },
): ExternalDiskSyncOutcome {
  if (incoming.sha256 === buffer.baseSha256) {
    return { buffer, action: "unchanged" }
  }

  if (!buffer.dirty) {
    return {
      buffer: createLoadedBuffer(buffer.relativePath, incoming.content, incoming.sha256),
      action: "reloaded",
    }
  }

  return {
    buffer: {
      relativePath: buffer.relativePath,
      content: buffer.content,
      savedContent: buffer.savedContent,
      baseSha256: buffer.baseSha256,
      dirty: true,
      conflict: {
        diskContent: incoming.content,
        diskSha256: incoming.sha256,
        diskMtimeMs: incoming.mtimeMs,
        reason: "external",
      },
    },
    action: "conflict",
  }
}

export function resolveConflictReloadFromDisk(buffer: ChapterDraftEntry): ChapterDraftEntry {
  if (!buffer.conflict) return buffer

  return createLoadedBuffer(buffer.relativePath, buffer.conflict.diskContent, buffer.conflict.diskSha256)
}

/** Computes 0-based character selection offsets for a 1-based line (and optional 1-based column). */
export function computeLineSelectionRange(content: string, lineNumber: number, column?: number): LineSelectionRange {
  if (content.length === 0) return { start: 0, end: 0, line: 1 }

  const lines = content.split("\n")
  const clampedLine = Math.max(1, Math.min(Math.floor(lineNumber), lines.length))

  const lineStartOffset = lines
    .slice(0, clampedLine - 1)
    .reduce((acc, rawLine) => acc + rawLine.length + 1, 0)

  const rawLineText = lines[clampedLine - 1] ?? ""
  const cleanLineLength = rawLineText.endsWith("\r") ? rawLineText.length - 1 : rawLineText.length
  const lineEndOffset = lineStartOffset + cleanLineLength

  if (column !== undefined && column > 1) {
    const colOffset = Math.min(cleanLineLength, Math.floor(column) - 1)

    return {
      start: lineStartOffset + colOffset,
      end: lineEndOffset,
      line: clampedLine,
    }
  }

  return {
    start: lineStartOffset,
    end: lineEndOffset,
    line: clampedLine,
  }
}

function severityRank(severity: ManuscriptDiagnosticSeverityDto): number {
  if (severity === "error") return 3

  if (severity === "warning") return 2

  return 1
}

export function buildLineSeverityIndex(
  diagnostics: readonly ManuscriptDiagnosticDto[],
): ReadonlyMap<number, ManuscriptDiagnosticSeverityDto> {
  const index = new Map<number, ManuscriptDiagnosticSeverityDto>()

  for (const item of diagnostics) {
    if (item.line === undefined || item.line < 1) continue
    const existing = index.get(item.line)

    if (!existing || severityRank(item.severity) > severityRank(existing)) {
      index.set(item.line, item.severity)
    }
  }

  return index
}

export function groupDiagnosticsBySource(
  diagnostics: readonly ManuscriptDiagnosticDto[],
): GroupedManuscriptDiagnostics {
  return {
    aiPatterns: diagnostics.filter((item) => item.source === "ai_patterns"),
    chapterCheck: diagnostics.filter((item) => item.source === "chapter_check"),
  }
}

export function formatHistoryTimestamp(iso: string): string {
  const date = new Date(iso)

  if (Number.isNaN(date.getTime())) return iso

  const pad2 = (n: number) => String(n).padStart(2, "0")

  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

export function buildPolishPrompt(input: {
  readonly locale: LocaleDto
  readonly relativePath: string
  readonly diagnostics: readonly ManuscriptDiagnosticDto[]
}): string {
  if (input.diagnostics.length === 0) return ""

  const isZh = input.locale === "zh"

  const header = isZh
    ? `请针对章节 \`${input.relativePath}\` 的以下 ${input.diagnostics.length} 处检测问题进行定点润色（先给出修改方案与替换段落，确认后再写入正文）：`
    : `Please polish the following ${input.diagnostics.length} issue(s) in chapter \`${input.relativePath}\` (propose targeted revisions first before writing back to disk):`

  const bullets = input.diagnostics.map((item, idx) => {
    const location =
      item.line !== undefined
        ? isZh
          ? `第 ${item.line} 行`
          : `Line ${item.line}`
        : isZh
          ? "全章"
          : "Chapter-wide"

    const sourceLabel =
      item.source === "ai_patterns"
        ? isZh
          ? "去 AI 味"
          : "AI Pattern"
        : isZh
          ? "章节体检"
          : "Chapter Check"

    const parts = [`${idx + 1}. [${sourceLabel} · ${item.severity}] (${location}) ${item.message}`]

    if (item.excerpt) {
      parts.push(isZh ? `   原句摘录：${item.excerpt}` : `   Excerpt: ${item.excerpt}`)
    }

    if (item.suggestion) {
      parts.push(isZh ? `   修改建议：${item.suggestion}` : `   Suggestion: ${item.suggestion}`)
    }

    return parts.join("\n")
  })

  return [header, "", ...bullets].join("\n")
}
