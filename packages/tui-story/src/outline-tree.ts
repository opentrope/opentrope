// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Outline, Setting & Chapter Tree filesystem scanner and reactive controller.
// Navigates 设定/角色|势力|世界观|文风|预设/, 大纲/ (volumes & chapter outlines), and 正文/ with character counts.

import fs from "node:fs"
import path from "node:path"
import { createMemo, createSignal } from "solid-js"
import { degradeRichTextForTerminal } from "./degrader"
import { formatLocalizedCharCount, getOutlineCategoryDirLabel, tr } from "./i18n"
import type {
  AssetBadge,
  OutlineNodeCategory,
  PrimaryMode,
  StoryLocale,
  StoryTreeEntry,
  StoryWorkspaceSummary,
} from "./types"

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
  万: 10000,
}

export function parseChineseNumeral(text: string): number | undefined {
  if (!text) return undefined
  let total = 0
  let section = 0
  let current = 0
  let matchedAny = false

  for (const ch of text) {
    if (ch in CHINESE_DIGITS) {
      current = CHINESE_DIGITS[ch]
      matchedAny = true
    } else if (ch in CHINESE_UNITS) {
      matchedAny = true
      const unit = CHINESE_UNITS[ch]
      if (unit === 10000) {
        section = (section + current) * unit
        total += section
        section = 0
        current = 0
      } else {
        section += (current === 0 ? 1 : current) * unit
        current = 0
      }
    } else {
      return undefined
    }
  }

  return matchedAny ? total + section + current : undefined
}

/**
 * Extracts a sortable numeric key from chapter/volume filenames such as
 * "第001章_初入江湖.md", "卷纲_第十二卷.md", or "chapter-14.md".
 */
export function parseNaturalOrder(fileName: string): number {
  const arabicMatch = /(?:第|卷|章|ch(?:apter)?|vol(?:ume)?|ep)?[\s_-]*(\d{1,6})/i.exec(fileName)
  if (arabicMatch) {
    return Number.parseInt(arabicMatch[1], 10)
  }
  const zhMatch = /第([零〇一二两三四五六七八九十百千万]+)[卷章回节幕]/.exec(fileName)
  if (zhMatch) {
    const parsed = parseChineseNumeral(zhMatch[1])
    if (parsed !== undefined) return parsed
  }
  return Number.MAX_SAFE_INTEGER
}

/**
 * Counts literary prose characters cleanly (excluding markdown syntax noise, code fences,
 * HTML/iframe/status blocks, and whitespace).
 */
export function countStoryCharacters(rawContent: string): {
  readonly literaryChars: number
  readonly rawChars: number
  readonly paragraphs: number
} {
  if (!rawContent) {
    return { literaryChars: 0, rawChars: 0, paragraphs: 0 }
  }
  const rawChars = rawContent.length

  // Strip fenced code blocks and degrade HTML/status blocks cleanly in write mode
  const withoutCodeFences = rawContent.replace(/```[\s\S]*?```/g, "")
  const degraded = degradeRichTextForTerminal(withoutCodeFences, {
    mode: "write",
    includeFoldMarkers: false,
  }).text

  // Remove markdown structural tokens (# headings, > quotes, list bullets, bold/italic markers)
  const plainProse = degraded
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/[*_`~]/g, "")
    .trim()

  const paragraphs = plainProse
    ? plainProse
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean).length
    : 0

  // Count non-whitespace characters (CJK ideographs, punctuation, alphanumerics)
  const literaryChars = plainProse.replace(/\s+/g, "").length

  return { literaryChars, rawChars, paragraphs }
}

export function formatCharCount(count: number, locale: StoryLocale = "en"): string {
  return formatLocalizedCharCount(count, locale)
}

export function detectAssetBadge(fileName: string, isDirectory: boolean): AssetBadge {
  if (isDirectory) return "dir"
  const lower = fileName.toLowerCase()
  if (lower.endsWith(".card.json")) return "card"
  if (lower.endsWith(".lorebook.json") || lower === "lorebook.json") return "lorebook"
  if (lower.endsWith(".preset.json")) return "preset"
  if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt")) return "markdown"
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json"
  return "markdown"
}

export function stripDisplayExtension(fileName: string): string {
  return fileName
    .replace(/\.card\.json$/i, "")
    .replace(/\.lorebook\.json$/i, "")
    .replace(/\.preset\.json$/i, "")
    .replace(/\.(md|markdown|txt|json|jsonc)$/i, "")
}

export function isStoryWorkspace(rootDir: string): boolean {
  if (!rootDir) return false
  try {
    if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) return false
    const markers = [".opentrope", "设定", "大纲", "正文", "追踪"]
    let hits = 0
    for (const marker of markers) {
      if (fs.existsSync(path.join(rootDir, marker))) {
        if (marker === ".opentrope") return true
        hits += 1
      }
    }
    return hits >= 2
  } catch {
    return false
  }
}

export interface VirtualWorkspaceFile {
  readonly relativePath: string
  readonly content?: string
  readonly charCount?: number
  readonly rawCharCount?: number
}

function classifySettingSubdir(subDirName: string): OutlineNodeCategory {
  if (subDirName === "角色") return "settings_character"
  if (subDirName === "势力") return "settings_faction"
  if (subDirName === "世界观") return "settings_world"
  if (subDirName === "文风") return "settings_style"
  if (subDirName === "预设") return "settings_preset"
  return "settings_misc"
}

function classifyOutlineFile(fileName: string): OutlineNodeCategory {
  if (/^卷纲|第.+卷/i.test(fileName)) return "outline_volume"
  if (/^细纲|第.+章/i.test(fileName)) return "outline_chapter"
  return "outline_master"
}

function sortEntries(a: StoryTreeEntry, b: StoryTreeEntry): number {
  if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1
  const orderA = a.orderKey ?? Number.MAX_SAFE_INTEGER
  const orderB = b.orderKey ?? Number.MAX_SAFE_INTEGER
  if (orderA !== orderB) return orderA - orderB
  return a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true })
}

/**
 * Pure builder turning an array of workspace-relative files into the structured
 * `设定/`, `大纲/`, and `正文/` navigation tree + summary metrics.
 */
export function buildOutlineTreeFromFiles(
  rootDir: string,
  files: readonly VirtualWorkspaceFile[],
): {
  readonly roots: readonly StoryTreeEntry[]
  readonly summary: StoryWorkspaceSummary
} {
  const settingSubdirsOrder = ["角色", "势力", "世界观", "文风", "预设"]
  const settingSubBuckets = new Map<string, StoryTreeEntry[]>()
  const settingMiscFiles: StoryTreeEntry[] = []
  const outlineFiles: StoryTreeEntry[] = []
  const chapterFiles: StoryTreeEntry[] = []

  let settingsCount = 0
  let characterCount = 0
  let factionCount = 0
  let worldCount = 0
  let styleCount = 0
  let volumeCount = 0
  let chapterOutlineCount = 0
  let totalChapterChars = 0

  for (const file of files) {
    const rel = file.relativePath.replace(/\\/g, "/").replace(/^\.?\//, "")
    const parts = rel.split("/").filter(Boolean)
    if (parts.length < 2) continue

    const top = parts[0]
    const fileName = parts[parts.length - 1]
    if (fileName.startsWith(".")) continue
    const absPath = path.join(rootDir, rel)
    const badge = detectAssetBadge(fileName, false)

    if (top === "设定") {
      settingsCount += 1
      if (parts.length >= 3) {
        const subDir = parts[1]
        const category = classifySettingSubdir(subDir)
        if (category === "settings_character") characterCount += 1
        else if (category === "settings_faction") factionCount += 1
        else if (category === "settings_world") worldCount += 1
        else if (category === "settings_style") styleCount += 1

        const bucket = settingSubBuckets.get(subDir) ?? []
        bucket.push({
          id: rel,
          name: fileName,
          title: stripDisplayExtension(fileName),
          relativePath: rel,
          absolutePath: absPath,
          kind: "file",
          category,
          badge,
          depth: 2,
          orderKey: parseNaturalOrder(fileName),
        })
        settingSubBuckets.set(subDir, bucket)
      } else {
        const isProtagonistCard = fileName.includes("主角") && badge === "card"
        const category: OutlineNodeCategory = isProtagonistCard ? "settings_character" : "settings_misc"
        if (isProtagonistCard) characterCount += 1
        settingMiscFiles.push({
          id: rel,
          name: fileName,
          title: stripDisplayExtension(fileName),
          relativePath: rel,
          absolutePath: absPath,
          kind: "file",
          category,
          badge,
          depth: 1,
          orderKey: isProtagonistCard ? 0 : parseNaturalOrder(fileName),
        })
      }
    } else if (top === "大纲") {
      const category = classifyOutlineFile(fileName)
      if (category === "outline_volume") volumeCount += 1
      else if (category === "outline_chapter") chapterOutlineCount += 1

      const categoryPriority = category === "outline_master" ? 0 : category === "outline_volume" ? 100000 : 200000
      const natural = parseNaturalOrder(fileName)
      const orderKey = categoryPriority + (natural === Number.MAX_SAFE_INTEGER ? 99999 : natural)
      outlineFiles.push({
        id: rel,
        name: fileName,
        title: stripDisplayExtension(fileName),
        relativePath: rel,
        absolutePath: absPath,
        kind: "file",
        category,
        badge,
        depth: 1,
        orderKey,
      })
    } else if (top === "正文") {
      const counted =
        file.charCount !== undefined
          ? { literaryChars: file.charCount, rawChars: file.rawCharCount ?? file.charCount }
          : countStoryCharacters(file.content ?? "")
      totalChapterChars += counted.literaryChars
      chapterFiles.push({
        id: rel,
        name: fileName,
        title: stripDisplayExtension(fileName),
        relativePath: rel,
        absolutePath: absPath,
        kind: "file",
        category: "chapter",
        badge,
        depth: 1,
        charCount: counted.literaryChars,
        rawCharCount: counted.rawChars,
        orderKey: parseNaturalOrder(fileName),
      })
    }
  }

  // Assemble 设定/ directory children
  const settingChildren: StoryTreeEntry[] = []
  const orderedSubdirs = [
    ...settingSubdirsOrder.filter((d) => settingSubBuckets.has(d)),
    ...[...settingSubBuckets.keys()].filter((d) => !settingSubdirsOrder.includes(d)).sort(),
  ]
  for (const subDir of orderedSubdirs) {
    const items = (settingSubBuckets.get(subDir) ?? []).sort(sortEntries)
    const rel = `设定/${subDir}`
    settingChildren.push({
      id: rel,
      name: subDir,
      title: subDir,
      relativePath: rel,
      absolutePath: path.join(rootDir, rel),
      kind: "directory",
      category: classifySettingSubdir(subDir),
      badge: "dir",
      depth: 1,
      children: items,
    })
  }
  settingChildren.push(...settingMiscFiles.sort(sortEntries))

  const sortedOutlines = outlineFiles.sort(sortEntries)
  const sortedChapters = chapterFiles.sort(sortEntries)

  const locale: StoryLocale = "en"
  const roots: StoryTreeEntry[] = [
    {
      id: "设定",
      name: "设定",
      title: `${getOutlineCategoryDirLabel("settings_root", locale) ?? "Settings"} (${settingsCount})`,
      relativePath: "设定",
      absolutePath: path.join(rootDir, "设定"),
      kind: "directory",
      category: "settings_root",
      badge: "dir",
      depth: 0,
      children: settingChildren,
    },
    {
      id: "大纲",
      name: "大纲",
      title: `${getOutlineCategoryDirLabel("outline_root", locale) ?? "Outline"} (${sortedOutlines.length})`,
      relativePath: "大纲",
      absolutePath: path.join(rootDir, "大纲"),
      kind: "directory",
      category: "outline_root",
      badge: "dir",
      depth: 0,
      children: sortedOutlines,
    },
    {
      id: "正文",
      name: "正文",
      title: `${getOutlineCategoryDirLabel("chapters_root", locale) ?? "Manuscript"} (${sortedChapters.length}${tr(locale, " ch", "章")} · ${formatCharCount(totalChapterChars, locale)})`,
      relativePath: "正文",
      absolutePath: path.join(rootDir, "正文"),
      kind: "directory",
      category: "chapters_root",
      badge: "dir",
      depth: 0,
      charCount: totalChapterChars,
      children: sortedChapters,
    },
  ]

  const isStoryProject =
    settingsCount > 0 || sortedOutlines.length > 0 || sortedChapters.length > 0 || isStoryWorkspace(rootDir)

  return {
    roots,
    summary: {
      rootDir,
      isStoryProject,
      settingsCount,
      characterCount,
      factionCount,
      worldCount,
      styleCount,
      outlineCount: sortedOutlines.length,
      volumeCount,
      chapterOutlineCount,
      chapterCount: sortedChapters.length,
      totalChapterChars,
    },
  }
}

function collectFilesRecursive(baseDir: string, currentRelDir: string, out: VirtualWorkspaceFile[], readContentForBody: boolean): void {
  const fullDir = path.join(baseDir, currentRelDir)
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(fullDir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue
    const rel = `${currentRelDir}/${entry.name}`
    const full = path.join(baseDir, rel)
    if (entry.isDirectory()) {
      collectFilesRecursive(baseDir, rel, out, readContentForBody)
    } else if (entry.isFile()) {
      if (readContentForBody && currentRelDir === "正文") {
        let content = ""
        try {
          content = fs.readFileSync(full, "utf8")
        } catch {
          content = ""
        }
        out.push({ relativePath: rel, content })
      } else {
        out.push({ relativePath: rel })
      }
    }
  }
}

/**
 * Scans an OpenTrope story workspace on disk for `设定/`, `大纲/`, and `正文/`.
 */
export function scanStoryWorkspace(rootDir: string): {
  readonly roots: readonly StoryTreeEntry[]
  readonly summary: StoryWorkspaceSummary
} {
  const files: VirtualWorkspaceFile[] = []
  for (const topDir of ["设定", "大纲", "正文"]) {
    const full = path.join(rootDir, topDir)
    if (fs.existsSync(full)) {
      collectFilesRecursive(rootDir, topDir, files, true)
    }
  }
  return buildOutlineTreeFromFiles(rootDir, files)
}

export type OutlineCategoryFilter = "all" | "settings" | "outline" | "chapters"

export const OUTLINE_CATEGORY_FILTER_ORDER: readonly OutlineCategoryFilter[] = [
  "all",
  "settings",
  "outline",
  "chapters",
] as const

export interface OutlineTreeRow {
  readonly entry: StoryTreeEntry
  readonly expanded: boolean
  readonly hasChildren: boolean
  readonly readOnlyLocked: boolean
}

function categoryMatchesFilter(category: OutlineNodeCategory, filter: OutlineCategoryFilter): boolean {
  if (filter === "all") return true
  if (filter === "settings") return category.startsWith("settings_")
  if (filter === "outline") return category.startsWith("outline_")
  if (filter === "chapters") return category === "chapters_root" || category === "chapter"
  return true
}

export function flattenOutlineTree(
  roots: readonly StoryTreeEntry[],
  options?: {
    readonly expandedIds?: ReadonlySet<string>
    readonly searchQuery?: string
    readonly categoryFilter?: OutlineCategoryFilter
    readonly mode?: PrimaryMode
  },
): readonly OutlineTreeRow[] {
  const expanded = options?.expandedIds ?? new Set<string>(["设定", "设定/角色", "设定/势力", "设定/世界观", "设定/文风", "大纲", "正文"])
  const query = (options?.searchQuery ?? "").trim().toLowerCase()
  const filter = options?.categoryFilter ?? "all"
  const lockBody = options?.mode === "plan"

  const rows: OutlineTreeRow[] = []

  const matchesTree = (entry: StoryTreeEntry): boolean => {
    if (!categoryMatchesFilter(entry.category, filter)) return false
    const selfMatch = !query || `${entry.name} ${entry.title} ${entry.relativePath}`.toLowerCase().includes(query)
    if (selfMatch) return true
    return (entry.children ?? []).some((child) => matchesTree(child))
  }

  const visit = (entry: StoryTreeEntry) => {
    if (!matchesTree(entry)) return
    const children = entry.children ?? []
    const hasChildren = entry.kind === "directory" && children.length > 0
    const isExpanded = hasChildren && (query.length > 0 || expanded.has(entry.id))
    const readOnlyLocked = lockBody && (entry.category === "chapters_root" || entry.category === "chapter")

    rows.push({
      entry,
      expanded: isExpanded,
      hasChildren,
      readOnlyLocked,
    })

    if (isExpanded) {
      for (const child of children) {
        visit(child)
      }
    }
  }

  for (const root of roots) {
    visit(root)
  }

  return rows
}

export interface OutlineTreeControllerOptions {
  readonly rootDir?: string
  readonly initialRoots?: readonly StoryTreeEntry[]
  readonly initialSummary?: StoryWorkspaceSummary
  readonly mode?: () => PrimaryMode
  readonly onSelectFile?: (entry: StoryTreeEntry) => void
}

export interface OutlineTreeController {
  readonly roots: () => readonly StoryTreeEntry[]
  readonly summary: () => StoryWorkspaceSummary
  readonly rows: () => readonly OutlineTreeRow[]
  readonly searchQuery: () => string
  readonly categoryFilter: () => OutlineCategoryFilter
  readonly selectedIndex: () => number
  readonly selectedRow: () => OutlineTreeRow | undefined
  readonly refreshFromDisk: (overrideRootDir?: string) => void
  readonly setTree: (roots: readonly StoryTreeEntry[], summary: StoryWorkspaceSummary) => void
  readonly setSearchQuery: (query: string) => void
  readonly setCategoryFilter: (filter: OutlineCategoryFilter) => void
  readonly cycleCategoryFilter: (delta?: 1 | -1) => OutlineCategoryFilter
  readonly toggleExpand: (id: string) => void
  readonly moveSelection: (delta: number) => void
  readonly activateSelected: () => StoryTreeEntry | undefined
}

const EMPTY_SUMMARY: StoryWorkspaceSummary = {
  rootDir: "",
  isStoryProject: false,
  settingsCount: 0,
  characterCount: 0,
  factionCount: 0,
  worldCount: 0,
  styleCount: 0,
  outlineCount: 0,
  volumeCount: 0,
  chapterOutlineCount: 0,
  chapterCount: 0,
  totalChapterChars: 0,
}

export function createOutlineTreeController(options?: OutlineTreeControllerOptions): OutlineTreeController {
  const initialScan =
    options?.initialRoots && options?.initialSummary
      ? { roots: options.initialRoots, summary: options.initialSummary }
      : options?.rootDir
        ? scanStoryWorkspace(options.rootDir)
        : { roots: [] as readonly StoryTreeEntry[], summary: EMPTY_SUMMARY }

  const [roots, setRoots] = createSignal<readonly StoryTreeEntry[]>(initialScan.roots)
  const [summary, setSummary] = createSignal<StoryWorkspaceSummary>(initialScan.summary)
  const [expandedIds, setExpandedIds] = createSignal<ReadonlySet<string>>(
    new Set(["设定", "设定/角色", "设定/势力", "设定/世界观", "设定/文风", "设定/预设", "大纲", "正文"]),
  )
  const [searchQuery, setSearchQuerySignal] = createSignal("")
  const [categoryFilter, setCategoryFilterSignal] = createSignal<OutlineCategoryFilter>("all")
  const [selectedIndex, setSelectedIndex] = createSignal(0)

  const rows = createMemo(() =>
    flattenOutlineTree(roots(), {
      expandedIds: expandedIds(),
      searchQuery: searchQuery(),
      categoryFilter: categoryFilter(),
      mode: options?.mode?.(),
    }),
  )

  const selectedRow = createMemo(() => {
    const list = rows()
    if (list.length === 0) return undefined
    return list[Math.max(0, Math.min(selectedIndex(), list.length - 1))]
  })

  const refreshFromDisk = (overrideRootDir?: string) => {
    const dir = overrideRootDir ?? options?.rootDir ?? summary().rootDir
    if (!dir) return
    const result = scanStoryWorkspace(dir)
    setRoots(result.roots)
    setSummary(result.summary)
  }

  const setTree = (nextRoots: readonly StoryTreeEntry[], nextSummary: StoryWorkspaceSummary) => {
    setRoots(nextRoots)
    setSummary(nextSummary)
  }

  const setSearchQuery = (query: string) => {
    setSearchQuerySignal(query)
    setSelectedIndex(0)
  }

  const setCategoryFilter = (filter: OutlineCategoryFilter) => {
    setCategoryFilterSignal(filter)
    setSelectedIndex(0)
  }

  const cycleCategoryFilter = (delta: 1 | -1 = 1): OutlineCategoryFilter => {
    const idx = OUTLINE_CATEGORY_FILTER_ORDER.indexOf(categoryFilter())
    const next =
      OUTLINE_CATEGORY_FILTER_ORDER[
        (idx + delta + OUTLINE_CATEGORY_FILTER_ORDER.length) % OUTLINE_CATEGORY_FILTER_ORDER.length
      ]
    setCategoryFilter(next)
    return next
  }

  const toggleExpand = (id: string) => {
    setExpandedIds((curr) => {
      const next = new Set(curr)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const moveSelection = (delta: number) => {
    const count = rows().length
    if (count === 0) {
      setSelectedIndex(0)
      return
    }
    setSelectedIndex((curr) => Math.max(0, Math.min(count - 1, curr + delta)))
  }

  const activateSelected = () => {
    const row = selectedRow()
    if (!row) return undefined
    if (row.entry.kind === "directory") {
      toggleExpand(row.entry.id)
      return row.entry
    }
    options?.onSelectFile?.(row.entry)
    return row.entry
  }

  return {
    roots,
    summary,
    rows,
    searchQuery,
    categoryFilter,
    selectedIndex,
    selectedRow,
    refreshFromDisk,
    setTree,
    setSearchQuery,
    setCategoryFilter,
    cycleCategoryFilter,
    toggleExpand,
    moveSelection,
    activateSelected,
  }
}
