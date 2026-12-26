export * as OpenTropeManuscriptEditor from "./manuscript-editor.js"

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  AI_PATTERN_SIGNAL_INDEX,
  checkChapterText,
  inferAiPatternMode,
  loadStyleWhitelist,
  padChapterNumber,
  parseChineseOrArabicNumber,
  sanitizeFileSegment,
  type AiPatternMode,
  type ChapterCheckReport,
  type PlatformAlias,
} from "@opentrope/story-core"
import type {
  GetManuscriptFileResponse,
  ManuscriptCheckRequest,
  ManuscriptCheckResponse,
  ManuscriptDiagnosticDto,
  ManuscriptHistoryEntryDto,
  ManuscriptOutlineOptionDto,
  ManuscriptStatsDto,
  OpenTropeBookFormat,
  RestoreManuscriptHistoryRequest,
  RestoreManuscriptHistoryResponse,
  SaveManuscriptFileRequest,
  SaveManuscriptFileResponse,
} from "./contract.js"
import { openTropeEventHub } from "./service.js"

const ALLOWED_ROOT_MANUSCRIPT_FILES = new Set(["正文.md", "小节大纲.md", "设定.md"])
const ALLOWED_TOP_MANUSCRIPT_DIRS = new Set(["正文", "大纲", "设定"])
const CJK_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g
const EN_WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z0-9]+)*/g
const CHAPTER_NUMBER_RE = /第\s*([0-9]+|[零〇一二两三四五六七八九十百千万]+)\s*章/

interface ConfinedWorkspacePath {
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

function assertNoEscapingSymlink(realRoot: string, segments: readonly string[], requireStrictInside: boolean): void {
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
      const linkTarget = fs.readlinkSync(cursor)
      const resolvedLink = path.resolve(path.dirname(cursor), linkTarget)
      const canonical = fs.existsSync(resolvedLink) ? fs.realpathSync.native(resolvedLink) : resolvedLink
      if (!isWithinRoot(realRoot, canonical, !requireStrictInside && i < segments.length - 1)) {
        throw new Error(`Invalid path: symlink "${segments.slice(0, i + 1).join("/")}" escapes workspace`)
      }
    }
    if (fs.existsSync(cursor)) {
      const canonical = fs.realpathSync.native(cursor)
      const isLast = i === segments.length - 1
      if (!isWithinRoot(realRoot, canonical, !(requireStrictInside && isLast))) {
        throw new Error(`Invalid path: "${segments.slice(0, i + 1).join("/")}" escapes workspace`)
      }
    }
  }
}

function normalizeRelativeInput(rawPath: string): string[] {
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
  if (segments.length === 0 || segments.some((seg) => !seg || seg === "." || seg === "..")) {
    throw new Error(`Invalid path: "${rawPath}" contains disallowed path segments`)
  }
  return segments
}

export function resolveConfinedManuscriptPath(rootDir: string, rawPath: string): ConfinedWorkspacePath {
  const dir = resolveWorkspaceDir(rootDir)
  const realRoot = realpathOrResolved(dir)
  const segments = normalizeRelativeInput(rawPath)

  if (segments.some((seg) => seg.startsWith("."))) {
    throw new Error(`Invalid path: hidden path "${rawPath}" is not allowed`)
  }

  const relativePath = segments.join("/")
  const isAllowedRootFile = segments.length === 1 && ALLOWED_ROOT_MANUSCRIPT_FILES.has(relativePath)
  const isAllowedSubdirFile = segments.length >= 2 && ALLOWED_TOP_MANUSCRIPT_DIRS.has(segments[0]!)
  if (!isAllowedRootFile && !isAllowedSubdirFile) {
    throw new Error(
      `Invalid path: "${rawPath}" is not allowed; only files under 正文/, 大纲/, 设定/ or root 正文.md / 小节大纲.md / 设定.md are accessible`,
    )
  }

  const absolutePath = path.resolve(realRoot, ...segments)
  if (!isWithinRoot(realRoot, absolutePath, false)) {
    throw new Error(`Invalid path: "${rawPath}" escapes workspace`)
  }
  assertNoEscapingSymlink(realRoot, segments, true)

  return { dir, realRoot, absolutePath, relativePath }
}

export function resolveConfinedHistoryPath(rootDir: string, rawHistoryPath: string): ConfinedWorkspacePath {
  const dir = resolveWorkspaceDir(rootDir)
  const realRoot = realpathOrResolved(dir)
  const segments = normalizeRelativeInput(rawHistoryPath)

  if (segments.length < 3 || segments[0] !== "正文" || segments[1] !== ".history") {
    throw new Error(`Invalid historyPath: "${rawHistoryPath}" must reside inside 正文/.history/`)
  }
  const innerSegments = segments.slice(2)
  if (innerSegments.some((seg) => seg.startsWith("."))) {
    throw new Error(`Invalid historyPath: hidden segment inside "${rawHistoryPath}" is not allowed`)
  }
  if (!innerSegments[innerSegments.length - 1]!.toLowerCase().endsWith(".md")) {
    throw new Error(`Invalid historyPath: "${rawHistoryPath}" must reference a .md snapshot`)
  }

  const relativePath = segments.join("/")
  const historyRoot = path.resolve(realRoot, "正文", ".history")
  const absolutePath = path.resolve(realRoot, ...segments)
  if (!isWithinRoot(historyRoot, absolutePath, false)) {
    throw new Error(`Invalid historyPath: "${rawHistoryPath}" escapes 正文/.history/`)
  }
  assertNoEscapingSymlink(realRoot, segments, true)

  return { dir, realRoot, absolutePath, relativePath }
}

export function computeSha256(content: string): string {
  return crypto.createHash("sha256").update(content, "utf-8").digest("hex")
}

export function computeManuscriptStats(content: string): ManuscriptStatsDto {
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

function writeTextAtomically(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`
  const tmpPath = `${targetPath}.tmp-${token}`
  fs.writeFileSync(tmpPath, content, "utf-8")
  fs.renameSync(tmpPath, targetPath)
}

function isChapterFilePath(relativePath: string): boolean {
  if (relativePath === "正文.md") return true
  return relativePath.startsWith("正文/") && relativePath.toLowerCase().endsWith(".md")
}

function formatSnapshotTimestamp(date: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, "0")
  const pad3 = (n: number) => String(n).padStart(3, "0")
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}-${pad3(date.getMilliseconds())}`
}

function chapterHistoryStem(relativePath: string): { readonly rawStem: string; readonly sanitizedStem: string } {
  const rawStem = path.basename(relativePath, ".md")
  const sanitizedStem = sanitizeFileSegment(rawStem) || "chapter"
  return { rawStem, sanitizedStem }
}

function createChapterHistorySnapshot(
  realRoot: string,
  relativePath: string,
  previousContent: string,
  previousSha256: string,
): string {
  const stem = chapterHistoryStem(relativePath)
  const historyDir = path.join(realRoot, "正文", ".history", stem.sanitizedStem)
  fs.mkdirSync(historyDir, { recursive: true })

  const stamp = formatSnapshotTimestamp(new Date())
  const shortSha = previousSha256.slice(0, 8)
  let fileName = `${stamp}_${shortSha}.md`
  let candidate = path.join(historyDir, fileName)
  let counter = 1
  while (fs.existsSync(candidate)) {
    fileName = `${stamp}_${shortSha}-${counter}.md`
    candidate = path.join(historyDir, fileName)
    counter += 1
  }

  writeTextAtomically(candidate, previousContent)
  return `正文/.history/${stem.sanitizedStem}/${fileName}`
}

function buildPreview(content: string): string {
  const singleLine = content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ")
  return singleLine.length > 160 ? `${singleLine.slice(0, 160)}…` : singleLine
}

function readHistoryEntry(realRoot: string, absPath: string): ManuscriptHistoryEntryDto | undefined {
  let stat: fs.Stats
  try {
    stat = fs.statSync(absPath)
  } catch {
    return undefined
  }
  if (!stat.isFile()) return undefined
  const content = fs.readFileSync(absPath, "utf-8")
  const rel = path.relative(realRoot, absPath).split(path.sep).join("/")
  return {
    historyPath: rel,
    fileName: path.basename(absPath),
    createdAt: new Date(stat.mtimeMs).toISOString(),
    mtimeMs: stat.mtimeMs,
    sha256: computeSha256(content),
    byteLength: Buffer.byteLength(content, "utf-8"),
    stats: computeManuscriptStats(content),
    preview: buildPreview(content),
  }
}

export function listChapterHistory(realRoot: string, relativePath: string): ManuscriptHistoryEntryDto[] {
  if (!isChapterFilePath(relativePath)) return []
  const historyBase = path.join(realRoot, "正文", ".history")
  if (!fs.existsSync(historyBase)) return []

  const stem = chapterHistoryStem(relativePath)
  const seen = new Set<string>()
  const entries: ManuscriptHistoryEntryDto[] = []

  // 1. Structured per-chapter directory: 正文/.history/<sanitizedStem>/*.md
  const structuredDir = path.join(historyBase, stem.sanitizedStem)
  if (fs.existsSync(structuredDir)) {
    for (const dirent of fs.readdirSync(structuredDir, { withFileTypes: true })) {
      if (!dirent.isFile() || dirent.name.startsWith(".") || !dirent.name.toLowerCase().endsWith(".md")) continue
      const abs = path.join(structuredDir, dirent.name)
      const item = readHistoryEntry(realRoot, abs)
      if (item && !seen.has(item.historyPath)) {
        seen.add(item.historyPath)
        entries.push(item)
      }
    }
  }

  // 2. Autosave flat backups: 正文/.history/<rawStem>.<timestamp>.md
  const flatPrefix = `${stem.rawStem}.`
  for (const dirent of fs.readdirSync(historyBase, { withFileTypes: true })) {
    if (!dirent.isFile() || dirent.name.startsWith(".")) continue
    if (!dirent.name.startsWith(flatPrefix) || !dirent.name.toLowerCase().endsWith(".md")) continue
    const abs = path.join(historyBase, dirent.name)
    const item = readHistoryEntry(realRoot, abs)
    if (item && !seen.has(item.historyPath)) {
      seen.add(item.historyPath)
      entries.push(item)
    }
  }

  return entries.sort((a, b) => b.mtimeMs - a.mtimeMs || b.fileName.localeCompare(a.fileName))
}

function extractOutlineTitle(absPath: string, fallbackName: string): string {
  try {
    const raw = fs.readFileSync(absPath, "utf-8")
    const firstHeading = raw
      .replace(/\r\n/g, "\n")
      .split("\n")
      .find((line) => /^#{1,3}\s+\S/.test(line.trim()))
    if (firstHeading) {
      return firstHeading.trim().replace(/^#{1,3}\s+/, "").trim()
    }
  } catch {
    // Fall back to filename stem
  }
  return fallbackName.replace(/\.md$/i, "")
}

function extractChapterNumber(name: string): number | null {
  const match = CHAPTER_NUMBER_RE.exec(name)
  if (!match?.[1]) return null
  return parseChineseOrArabicNumber(match[1])
}

function outlineSortRank(relPath: string): number {
  const base = path.basename(relPath)
  if (base === "大纲.md" || base === "小节大纲.md") return 0
  if (base.startsWith("卷纲")) return 1
  if (base.startsWith("细纲")) return 2
  return 3
}

function listAvailableOutlines(realRoot: string): ManuscriptOutlineOptionDto[] {
  const items: ManuscriptOutlineOptionDto[] = []

  const outlineDir = path.join(realRoot, "大纲")
  if (fs.existsSync(outlineDir)) {
    for (const dirent of fs.readdirSync(outlineDir, { withFileTypes: true })) {
      if (!dirent.isFile() || dirent.name.startsWith(".") || !dirent.name.toLowerCase().endsWith(".md")) continue
      const abs = path.join(outlineDir, dirent.name)
      items.push({
        relativePath: `大纲/${dirent.name}`,
        title: extractOutlineTitle(abs, dirent.name),
      })
    }
  }

  const shortOutline = path.join(realRoot, "小节大纲.md")
  if (fs.existsSync(shortOutline) && fs.statSync(shortOutline).isFile()) {
    items.push({
      relativePath: "小节大纲.md",
      title: extractOutlineTitle(shortOutline, "小节大纲.md"),
    })
  }

  return items.sort((a, b) => {
    const rankDiff = outlineSortRank(a.relativePath) - outlineSortRank(b.relativePath)
    if (rankDiff !== 0) return rankDiff
    const numA = extractChapterNumber(a.relativePath) ?? Number.MAX_SAFE_INTEGER
    const numB = extractChapterNumber(b.relativePath) ?? Number.MAX_SAFE_INTEGER
    if (numA !== numB) return numA - numB
    return a.relativePath.localeCompare(b.relativePath, "zh-CN")
  })
}

function resolvePairedOutlinePath(
  relativePath: string,
  availableOutlines: readonly ManuscriptOutlineOptionDto[],
): string | undefined {
  if (availableOutlines.length === 0) return undefined
  if (relativePath.startsWith("大纲/") || relativePath === "小节大纲.md") return undefined

  const outlineSet = new Set(availableOutlines.map((o) => o.relativePath))

  if (relativePath === "正文.md") {
    if (outlineSet.has("小节大纲.md")) return "小节大纲.md"
    if (outlineSet.has("大纲/大纲.md")) return "大纲/大纲.md"
    return availableOutlines[0]?.relativePath
  }

  if (relativePath.startsWith("正文/")) {
    const chapterNum = extractChapterNumber(path.basename(relativePath))
    if (chapterNum !== null) {
      const exactPadded = `大纲/细纲_第${padChapterNumber(chapterNum)}章.md`
      if (outlineSet.has(exactPadded)) return exactPadded

      const chapterMatch = availableOutlines.find((item) => {
        const base = path.basename(item.relativePath)
        return base.startsWith("细纲") && extractChapterNumber(base) === chapterNum
      })
      if (chapterMatch) return chapterMatch.relativePath
    }

    if (outlineSet.has("大纲/大纲.md")) return "大纲/大纲.md"
    const volumeOutline = availableOutlines.find((item) => path.basename(item.relativePath).startsWith("卷纲"))
    if (volumeOutline) return volumeOutline.relativePath
    return availableOutlines[0]?.relativePath
  }

  return undefined
}

function readProjectMeta(realRoot: string): { readonly format?: OpenTropeBookFormat; readonly platform?: string } {
  const projectMetaPath = path.join(realRoot, ".opentrope", "project.json")
  if (!fs.existsSync(projectMetaPath)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(projectMetaPath, "utf-8")) as Record<string, unknown>
    const format: OpenTropeBookFormat | undefined =
      parsed.format === "short" || parsed.format === "long" ? parsed.format : undefined
    const platform = typeof parsed.platform === "string" && parsed.platform.trim() ? parsed.platform.trim() : undefined
    return { ...(format ? { format } : {}), ...(platform ? { platform } : {}) }
  } catch {
    return {}
  }
}

// ---------------------------------------------------------------------------
// 1. GET /api/experimental/opentrope/manuscript/file
// ---------------------------------------------------------------------------

export async function getManuscriptFile(options: {
  readonly dir?: string
  readonly path: string
}): Promise<GetManuscriptFileResponse> {
  const target = resolveConfinedManuscriptPath(options.dir ?? process.cwd(), options.path)
  if (!fs.existsSync(target.absolutePath)) {
    throw new Error(`Manuscript file not found: ${target.relativePath}`)
  }
  const stat = fs.statSync(target.absolutePath)
  if (!stat.isFile()) {
    throw new Error(`Invalid path: "${target.relativePath}" is not a regular file`)
  }

  const content = fs.readFileSync(target.absolutePath, "utf-8")
  const availableOutlines = listAvailableOutlines(target.realRoot)
  const pairedOutlinePath = resolvePairedOutlinePath(target.relativePath, availableOutlines)
  const history = listChapterHistory(target.realRoot, target.relativePath)

  return {
    ok: true,
    dir: target.dir,
    relativePath: target.relativePath,
    content,
    mtimeMs: stat.mtimeMs,
    sha256: computeSha256(content),
    stats: computeManuscriptStats(content),
    ...(pairedOutlinePath ? { pairedOutlinePath } : {}),
    availableOutlines,
    history,
  }
}

// ---------------------------------------------------------------------------
// 2. PUT /api/experimental/opentrope/manuscript/file
// ---------------------------------------------------------------------------

export async function saveManuscriptFile(request: SaveManuscriptFileRequest): Promise<SaveManuscriptFileResponse> {
  if (typeof request.content !== "string") {
    throw new Error("Invalid content: `content` must be a string")
  }
  const target = resolveConfinedManuscriptPath(request.dir ?? process.cwd(), request.path)
  const existed = fs.existsSync(target.absolutePath)

  let previousContent: string | undefined
  let previousSha256: string | undefined

  if (existed) {
    const stat = fs.statSync(target.absolutePath)
    if (!stat.isFile()) {
      throw new Error(`Invalid path: "${target.relativePath}" is not a regular file`)
    }
    previousContent = fs.readFileSync(target.absolutePath, "utf-8")
    previousSha256 = computeSha256(previousContent)

    if (request.expectedSha256 && request.expectedSha256 !== previousSha256 && request.force !== true) {
      return {
        ok: false,
        conflict: true,
        error: `Manuscript file "${target.relativePath}" changed on disk since last read (expected ${request.expectedSha256.slice(0, 12)}, current ${previousSha256.slice(0, 12)})`,
        dir: target.dir,
        relativePath: target.relativePath,
        currentSha256: previousSha256,
        currentMtimeMs: stat.mtimeMs,
        diskContent: previousContent,
      }
    }
  }

  const contentChanged = previousContent !== undefined && previousContent !== request.content
  let snapshotCreated: string | undefined
  if (
    contentChanged &&
    previousContent !== undefined &&
    previousSha256 !== undefined &&
    isChapterFilePath(target.relativePath) &&
    request.createHistorySnapshot !== false
  ) {
    snapshotCreated = createChapterHistorySnapshot(target.realRoot, target.relativePath, previousContent, previousSha256)
  }

  writeTextAtomically(target.absolutePath, request.content)
  const newStat = fs.statSync(target.absolutePath)
  const newSha256 = computeSha256(request.content)
  const stats = computeManuscriptStats(request.content)
  const history = listChapterHistory(target.realRoot, target.relativePath)

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir: target.dir,
    reason: isChapterFilePath(target.relativePath) ? "chapter-written" : "manuscript-saved",
    payload: {
      relativePath: target.relativePath,
      sha256: newSha256,
      ...(snapshotCreated ? { snapshotCreated } : {}),
    },
  })

  return {
    ok: true,
    dir: target.dir,
    relativePath: target.relativePath,
    sha256: newSha256,
    mtimeMs: newStat.mtimeMs,
    stats,
    ...(snapshotCreated ? { snapshotCreated } : {}),
    history,
  }
}

// ---------------------------------------------------------------------------
// 3. POST /api/experimental/opentrope/manuscript/history/restore
// ---------------------------------------------------------------------------

export async function restoreManuscriptHistory(
  request: RestoreManuscriptHistoryRequest,
): Promise<RestoreManuscriptHistoryResponse> {
  const dir = request.dir ?? process.cwd()
  const target = resolveConfinedManuscriptPath(dir, request.path)
  if (!isChapterFilePath(target.relativePath)) {
    throw new Error(`Invalid path: history restore is only supported for chapter files, got "${target.relativePath}"`)
  }
  const historyTarget = resolveConfinedHistoryPath(dir, request.historyPath)
  if (!fs.existsSync(historyTarget.absolutePath)) {
    throw new Error(`History snapshot not found: ${historyTarget.relativePath}`)
  }
  if (!fs.statSync(historyTarget.absolutePath).isFile()) {
    throw new Error(`Invalid historyPath: "${historyTarget.relativePath}" is not a regular file`)
  }

  const restoredContent = fs.readFileSync(historyTarget.absolutePath, "utf-8")
  let backupCreated: string | undefined

  if (fs.existsSync(target.absolutePath) && fs.statSync(target.absolutePath).isFile()) {
    const currentContent = fs.readFileSync(target.absolutePath, "utf-8")
    if (currentContent !== restoredContent) {
      backupCreated = createChapterHistorySnapshot(
        target.realRoot,
        target.relativePath,
        currentContent,
        computeSha256(currentContent),
      )
    }
  }

  writeTextAtomically(target.absolutePath, restoredContent)
  const stat = fs.statSync(target.absolutePath)
  const sha256 = computeSha256(restoredContent)
  const stats = computeManuscriptStats(restoredContent)
  const history = listChapterHistory(target.realRoot, target.relativePath)

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir: target.dir,
    reason: "manuscript-restored",
    payload: {
      relativePath: target.relativePath,
      restoredFrom: historyTarget.relativePath,
      sha256,
      ...(backupCreated ? { backupCreated } : {}),
    },
  })

  return {
    ok: true,
    dir: target.dir,
    relativePath: target.relativePath,
    content: restoredContent,
    sha256,
    mtimeMs: stat.mtimeMs,
    stats,
    ...(backupCreated ? { backupCreated } : {}),
    history,
  }
}

// ---------------------------------------------------------------------------
// 4. POST /api/experimental/opentrope/manuscript/check
// ---------------------------------------------------------------------------

function detectBookFormat(
  realRoot: string,
  content: string,
  relativePath: string | undefined,
  explicit?: OpenTropeBookFormat,
): AiPatternMode {
  if (explicit === "long" || explicit === "short") return explicit
  const projectMeta = readProjectMeta(realRoot)
  if (projectMeta.format) return projectMeta.format
  if (relativePath === "正文.md") return "short"
  const hasShortRoot = fs.existsSync(path.join(realRoot, "正文.md")) || fs.existsSync(path.join(realRoot, "小节大纲.md"))
  const hasLongDir = fs.existsSync(path.join(realRoot, "正文"))
  if (hasShortRoot && !hasLongDir) return "short"
  return inferAiPatternMode(content, relativePath ? path.join(realRoot, relativePath) : undefined)
}

function findFirstLongParagraphLine(lines: readonly string[]): number | undefined {
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    if (trimmed.replace(/\s+/g, "").length > 100) return i + 1
  }
  return undefined
}

function buildDiagnosticsFromReport(content: string, report: ChapterCheckReport): ManuscriptDiagnosticDto[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n")
  const diagnostics: ManuscriptDiagnosticDto[] = []
  let seq = 0
  const nextId = (source: ManuscriptDiagnosticDto["source"], ruleId: string) => `${source}:${++seq}:${ruleId}`

  // 1. AI pattern findings (already include exact 1-based line & column)
  if (report.aiPatterns) {
    for (const finding of report.aiPatterns.findings) {
      const severity: ManuscriptDiagnosticDto["severity"] =
        finding.severity === "blocking"
          ? "error"
          : finding.severity === "review_required"
            ? "warning"
            : "info"
      const signal = AI_PATTERN_SIGNAL_INDEX[finding.type]
      diagnostics.push({
        id: nextId("ai_patterns", finding.type),
        source: "ai_patterns",
        severity,
        category: finding.category,
        ruleId: finding.type,
        message: finding.message,
        line: finding.line,
        column: finding.column,
        ...(finding.excerpt ? { excerpt: finding.excerpt } : {}),
        ...(signal?.guidance ? { suggestion: signal.guidance } : {}),
      })
    }
  }

  // 2. Chapter check punctuation findings (exact 1-based line & column)
  for (const punct of report.punctuation.findings) {
    const lineText = lines[punct.line - 1]?.trim()
    diagnostics.push({
      id: nextId("chapter_check", punct.type),
      source: "chapter_check",
      severity: "error",
      category: "punctuation",
      ruleId: punct.type,
      message: punct.message,
      line: punct.line,
      column: punct.column,
      ...(lineText ? { excerpt: lineText.slice(0, 120) } : {}),
    })
  }

  // 3. Duplicate headings (exact 1-based line)
  for (const dup of report.duplicateHeadings) {
    diagnostics.push({
      id: nextId("chapter_check", dup.type),
      source: "chapter_check",
      severity: "error",
      category: "heading",
      ruleId: dup.type,
      message: dup.message,
      line: dup.line,
      column: 1,
      excerpt: dup.heading,
      suggestion: `删除重复标题，保留第 ${dup.firstLine} 行的主标题。`,
    })
  }

  // 4. Wordcount diagnostics
  if (report.wordcount.status !== "internal_pass") {
    const wc = report.wordcount
    const severity: ManuscriptDiagnosticDto["severity"] =
      wc.status === "invalid" ? "error" : wc.status === "borderline" ? "info" : "warning"
    const bandLabel = wc.userBand ? `${wc.userBand.min}–${wc.userBand.max}` : `${wc.target}`
    const message =
      wc.invalidReason ??
      (wc.status === "under"
        ? `当前正文字数 ${wc.actual} 字，低于目标区间（${bandLabel} 字）。`
        : wc.status === "over"
          ? `当前正文字数 ${wc.actual} 字，高于目标区间（${bandLabel} 字）。`
          : `当前正文字数 ${wc.actual} 字，处于目标边界附近（目标 ${wc.target} 字）。`)
    diagnostics.push({
      id: nextId("chapter_check", `wordcount-${wc.status}`),
      source: "chapter_check",
      severity,
      category: "wordcount",
      ruleId: `wordcount-${wc.status}`,
      message,
      line: 1,
      column: 1,
    })
  }

  // 5. Paragraph rhythm advisories
  const firstLongLine = findFirstLongParagraphLine(lines)
  for (const adv of report.rhythm.advisories) {
    const isDense = adv.code.includes("over_100") || adv.code.includes("dense") || adv.code.includes("long")
    const severity: ManuscriptDiagnosticDto["severity"] =
      report.rhythm.verticalReadingRating === "too_dense" || report.rhythm.verticalReadingRating === "camera_report"
        ? "warning"
        : "info"
    diagnostics.push({
      id: nextId("chapter_check", adv.code),
      source: "chapter_check",
      severity,
      category: "rhythm",
      ruleId: adv.code,
      message: adv.message,
      ...(isDense && firstLongLine !== undefined ? { line: firstLongLine, column: 1 } : {}),
    })
  }

  return diagnostics
}

export async function checkManuscriptContent(request: ManuscriptCheckRequest): Promise<ManuscriptCheckResponse> {
  if (typeof request.content !== "string") {
    throw new Error("Invalid content: `content` must be a string")
  }
  const dir = resolveWorkspaceDir(request.dir)
  const realRoot = realpathOrResolved(dir)

  let relativePath: string | undefined
  if (request.path && request.path.trim()) {
    const confined = resolveConfinedManuscriptPath(dir, request.path)
    relativePath = confined.relativePath
  }

  const projectMeta = readProjectMeta(realRoot)
  const bookFormat = detectBookFormat(realRoot, request.content, relativePath, request.bookFormat)
  const platformInput = request.platform?.trim() || projectMeta.platform
  const whitelistPath = path.join(realRoot, ".deslop-whitelist")
  const whitelist = fs.existsSync(whitelistPath) ? loadStyleWhitelist(whitelistPath) : []

  const report = checkChapterText(request.content, {
    mode: bookFormat,
    ...(platformInput ? { platform: platformInput as PlatformAlias } : {}),
    ...(typeof request.target === "number" && Number.isFinite(request.target) ? { target: request.target } : {}),
    whitelist,
    includeAiPatterns: true,
    respectSkip: true,
  })

  const diagnostics = buildDiagnosticsFromReport(request.content, report)
  const errorCount = diagnostics.filter((d) => d.severity === "error").length
  const warningCount = diagnostics.filter((d) => d.severity === "warning").length
  const infoCount = diagnostics.filter((d) => d.severity === "info").length
  const stats = computeManuscriptStats(request.content)
  const rawScore = 100 - errorCount * 15 - warningCount * 5 - infoCount
  const score = Math.max(0, Math.min(100, rawScore))
  const passed = errorCount === 0 && (report.aiPatterns ? report.aiPatterns.passed : true)

  return {
    ok: true,
    dir,
    ...(relativePath ? { relativePath } : {}),
    bookFormat: report.mode,
    ...(report.platform ? { platform: report.platform } : {}),
    status: report.status,
    passed,
    score,
    issueCount: diagnostics.length,
    counts: {
      error: errorCount,
      warning: warningCount,
      info: infoCount,
      total: diagnostics.length,
    },
    stats,
    cjkChars: stats.cjkChars,
    enWords: stats.enWords,
    visibleChars: report.wordcount.actual,
    wordcountTarget: report.wordcount.target,
    wordcountStatus: report.wordcount.status,
    diagnostics,
  }
}
