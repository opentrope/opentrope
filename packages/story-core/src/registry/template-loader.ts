/**
 * @opentrope/story-core — Overlay-Aware MIT Template Loader
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Composes verbatim MIT-licensed `oh-story-claudecode` upstream methodology files
 * (`templates/oh-story/upstream/`) with OpenTrope's Tavern-adapted overlay layer
 * (`templates/oh-story/overlay/`) at load time without mutating upstream sources.
 * Also exposes `listBuiltinSkillFiles()` for OpenCode/OpenTrope skill discovery.
 */

import fs from "node:fs"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import type { BookFormat, SkillName, SubagentName } from "../types.ts"
import { bundledTemplates, type BundledTemplatesArchive } from "./bundled-templates.ts"
import { BUILTIN_SKILLS, listSkillDefinitions } from "./skills.ts"
import { BUILTIN_SUBAGENTS, listSubagentDefinitions } from "./subagents.ts"

export interface TemplateLoadResult {
  path: string
  content: string
  attribution: "oh-story-claudecode (MIT)"
  upstreamPath?: string
  overlayPath?: string
  overlayApplied?: boolean
}

export interface TemplateLoadOptions {
  /** Whether to compose the OpenTrope overlay on top of upstream prose (default: true). */
  includeOverlay?: boolean
}

export interface TemplateLoaderOptions {
  /** Explicit bundled template archive (used by compiled binaries and unit tests). */
  readonly bundled?: BundledTemplatesArchive
}

export interface BuiltinSkillFileEntry {
  /** Canonical skill ID / slash command name, e.g. "story-long-write". */
  id: SkillName
  /** Display/canonical skill name matching frontmatter `name`. */
  name: SkillName
  /** Description parsed from upstream frontmatter (falling back to registry summary). */
  description: string
  /** Absolute disk path or virtual `skill://<id>/SKILL.md` URI in compiled binaries. */
  filePath: string
  /** Absolute skill directory path or virtual `skill://<id>` URI in compiled binaries. */
  skillDir: string
  /** Absolute path to the OpenTrope overlay file, if one exists. */
  overlayPath?: string
  /** True when loaded from compiled-binary bundled templates instead of disk. */
  bundled?: boolean
  /** Additional relative files under the skill directory (e.g. `references/...`) when bundled. */
  virtualFiles?: Record<string, string>
  /** Full composed markdown (YAML frontmatter + upstream prose + OpenTrope overlay). */
  content: string
  /** Frontmatter-stripped markdown body ready for Skill.Info.content. */
  body: string
  attribution: "oh-story-claudecode (MIT)"
}

export interface TemplateCatalog {
  agents: string[]
  skills: string[]
  longGenres: string[]
  shortGenres: string[]
  references: string[]
}

export interface UpstreamManifestSummary {
  schemaVersion: number
  upstream: {
    name: string
    repo: string
    license: string
    version: string
    commit: string | null
  }
  skillDirs: string[]
  fileCount: number
  files: Record<string, { sha256: string; bytes: number }>
}

export interface OverlayManifestSummary {
  schemaVersion: number
  description?: string
  patches: Array<{
    id: string
    overlayFile: string
    targets: string[]
    strategy: string
    description?: string
  }>
}

const REFERENCE_SEARCH_DIRS = [
  "story-long-write/references",
  "story-deslop/references",
  "story-setup/references/agent-references",
  "story-review/references",
  "story-short-write/references",
  "story-long-analyze/references",
  "story-short-analyze/references",
  "story-import/references",
] as const

const SUBAGENT_SET = new Set<string>(Object.keys(BUILTIN_SUBAGENTS))
const SKILL_SET = new Set<string>(Object.keys(BUILTIN_SKILLS))

function splitFrontmatter(markdown: string): {
  frontmatter: string | null
  body: string
  description?: string
} {
  const normalized = markdown.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n")
  if (!normalized.startsWith("---\n")) {
    return { frontmatter: null, body: normalized }
  }
  const endIdx = normalized.indexOf("\n---", 4)
  if (endIdx === -1) {
    return { frontmatter: null, body: normalized }
  }
  const fmBlock = normalized.slice(4, endIdx)
  const afterClose = normalized.slice(endIdx + 4)
  const body = afterClose.startsWith("\n") ? afterClose.slice(1) : afterClose

  let description: string | undefined
  const singleLineDesc = /^description:\s*(?:"([^"]*)"|'([^']*)'|([^|\n>].*))\s*$/m.exec(fmBlock)
  if (singleLineDesc) {
    description = (singleLineDesc[1] ?? singleLineDesc[2] ?? singleLineDesc[3] ?? "").trim()
  } else {
    const multiLineDesc = /^description:\s*[|>]-?\s*\n((?:[ \t]+.*\n?)+)/m.exec(fmBlock)
    if (multiLineDesc) {
      description = multiLineDesc[1]!
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ")
    }
  }

  return { frontmatter: fmBlock, body, description }
}

function composeUpstreamAndOverlay(
  upstreamContent: string,
  overlayContent: string | null,
  overlayLabel?: string,
): string {
  const base = upstreamContent.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").trimEnd()
  if (!overlayContent || !overlayContent.trim()) {
    return `${base}\n`
  }
  const patch = overlayContent.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").trim()
  const marker = overlayLabel ? `<!-- opentrope-overlay: ${overlayLabel} -->\n` : ""
  return `${base}\n\n---\n\n${marker}${patch}\n`
}

const VIRTUAL_TEMPLATES_ROOT = "/$bunfs/opentrope-templates/oh-story"
const decodedArchiveCache = new WeakMap<BundledTemplatesArchive, ReadonlyMap<string, string>>()

export function decodeBundledTemplates(archive: BundledTemplatesArchive): ReadonlyMap<string, string> {
  const cached = decodedArchiveCache.get(archive)
  if (cached) return cached

  const raw = gunzipSync(Buffer.from(archive.data, "base64")).toString("utf-8")
  const parsed = JSON.parse(raw) as Record<string, string>
  const files = new Map<string, string>()
  for (const [relPath, content] of Object.entries(parsed)) {
    files.set(relPath.replace(/^\/+/, "").replace(/\\/g, "/"), content)
  }
  decodedArchiveCache.set(archive, files)
  return files
}

export function getBuiltinTemplatesRoot(): string {
  return path.resolve(import.meta.dir, "../../templates/oh-story")
}

export class TemplateLoader {
  private readonly templateRoot: string
  private readonly bundledFiles: ReadonlyMap<string, string> | undefined
  private readonly cache = new Map<string, TemplateLoadResult>()

  constructor(templateRoot?: string, options?: TemplateLoaderOptions) {
    const defaultRoot = getBuiltinTemplatesRoot()
    const resolvedRoot = path.resolve(templateRoot ?? defaultRoot)
    const diskExists = fs.existsSync(resolvedRoot)
    const activeArchive =
      options?.bundled ??
      (!diskExists && (templateRoot === undefined || resolvedRoot === path.resolve(defaultRoot))
        ? bundledTemplates
        : undefined)

    this.bundledFiles = activeArchive ? decodeBundledTemplates(activeArchive) : undefined
    this.templateRoot = this.bundledFiles ? VIRTUAL_TEMPLATES_ROOT : resolvedRoot
  }

  isBundled(): boolean {
    return this.bundledFiles !== undefined
  }

  private joinPath(...segments: string[]): string {
    return this.bundledFiles ? path.posix.join(...segments) : path.join(...segments)
  }

  private baseName(targetPath: string): string {
    return this.bundledFiles ? path.posix.basename(targetPath) : path.basename(targetPath)
  }

  private bundledKeyFor(absPath: string): string | null {
    if (absPath === this.templateRoot) return ""
    const prefix = `${this.templateRoot}/`
    if (absPath.startsWith(prefix)) return absPath.slice(prefix.length)
    return null
  }

  private pathExists(absPath: string): boolean {
    if (!this.bundledFiles) return fs.existsSync(absPath)
    const key = this.bundledKeyFor(absPath)
    if (key === null) return false
    if (key === "") return this.bundledFiles.size > 0
    if (this.bundledFiles.has(key)) return true
    const dirPrefix = `${key}/`
    for (const candidate of this.bundledFiles.keys()) {
      if (candidate.startsWith(dirPrefix)) return true
    }
    return false
  }

  private isFilePath(absPath: string): boolean {
    if (!this.bundledFiles) return fs.existsSync(absPath) && fs.statSync(absPath).isFile()
    const key = this.bundledKeyFor(absPath)
    return key !== null && this.bundledFiles.has(key)
  }

  private listMarkdownFilesInDir(absDir: string): string[] {
    if (!this.bundledFiles) {
      if (!fs.existsSync(absDir)) return []
      return fs
        .readdirSync(absDir)
        .filter((f) => f.endsWith(".md"))
        .sort()
    }
    const key = this.bundledKeyFor(absDir)
    if (key === null) return []
    const prefix = key ? `${key}/` : ""
    const entries: string[] = []
    for (const candidate of this.bundledFiles.keys()) {
      if (!candidate.startsWith(prefix)) continue
      const rest = candidate.slice(prefix.length)
      if (!rest.includes("/") && rest.endsWith(".md")) {
        entries.push(rest)
      }
    }
    return entries.sort()
  }

  private collectBundledSkillFiles(name: SkillName, includeOverlay: boolean): Record<string, string> | undefined {
    if (!this.bundledFiles) return undefined
    const prefix = `upstream/${name}/`
    const files: Record<string, string> = {}
    for (const [key, rawContent] of this.bundledFiles.entries()) {
      if (!key.startsWith(prefix)) continue
      const rel = key.slice(prefix.length)
      if (!rel || rel === "SKILL.md") continue
      if (includeOverlay && rel.startsWith("references/")) {
        const refBase = path.posix.basename(rel)
        const overlayKey = `overlay/references/${refBase}`
        const overlayText = this.bundledFiles.get(overlayKey)
        if (overlayText) {
          files[rel] = composeUpstreamAndOverlay(rawContent, overlayText, overlayKey)
          continue
        }
      }
      files[rel] = rawContent
    }
    return Object.keys(files).length > 0 ? files : undefined
  }

  getRoot(): string {
    return this.templateRoot
  }

  getUpstreamRoot(): string {
    return this.joinPath(this.templateRoot, "upstream")
  }

  getOverlayRoot(): string {
    return this.joinPath(this.templateRoot, "overlay")
  }

  hasUpstreamLayout(): boolean {
    return this.pathExists(this.getUpstreamRoot())
  }

  private assertWithinRoot(targetPath: string, originalInput: string): string {
    if (this.bundledFiles) {
      const resolved = path.posix.resolve(targetPath.replace(/\\/g, "/"))
      if (resolved !== this.templateRoot && !resolved.startsWith(`${this.templateRoot}/`)) {
        throw new Error(`Template path escapes template root: ${originalInput}`)
      }
      return resolved
    }
    const resolved = path.resolve(targetPath)
    if (resolved !== this.templateRoot && !resolved.startsWith(`${this.templateRoot}${path.sep}`)) {
      throw new Error(`Template path escapes template root: ${originalInput}`)
    }
    return resolved
  }

  private readCachedFile(absPath: string): string {
    if (this.bundledFiles) {
      const key = this.bundledKeyFor(absPath)
      const content = key !== null ? this.bundledFiles.get(key) : undefined
      if (content === undefined) {
        throw new Error(`Template file not found: ${absPath}`)
      }
      return content
    }
    if (!fs.existsSync(absPath)) {
      throw new Error(`Template file not found: ${absPath}`)
    }
    return fs.readFileSync(absPath, "utf-8")
  }

  private loadComposed(
    cacheKey: string,
    upstreamAbsPath: string,
    overlayAbsPath: string | null,
    overlayLabel: string | undefined,
    includeOverlay: boolean,
  ): TemplateLoadResult {
    const fullKey = `${cacheKey}::overlay=${includeOverlay ? "1" : "0"}`
    const cached = this.cache.get(fullKey)
    if (cached) return cached

    const upstreamText = this.readCachedFile(upstreamAbsPath)
    const hasOverlay = Boolean(includeOverlay && overlayAbsPath && this.isFilePath(overlayAbsPath))
    const overlayText = hasOverlay && overlayAbsPath ? this.readCachedFile(overlayAbsPath) : null
    const content = composeUpstreamAndOverlay(upstreamText, overlayText, hasOverlay ? overlayLabel : undefined)

    const result: TemplateLoadResult = {
      path: upstreamAbsPath,
      content,
      attribution: "oh-story-claudecode (MIT)",
      upstreamPath: upstreamAbsPath,
      ...(hasOverlay && overlayAbsPath ? { overlayPath: overlayAbsPath } : {}),
      overlayApplied: hasOverlay,
    }
    this.cache.set(fullKey, result)
    return result
  }

  loadRelative(relativePath: string, options?: TemplateLoadOptions): TemplateLoadResult {
    const safeRel = relativePath.replace(/^\/+/, "").replace(/\\/g, "/")
    const includeOverlay = options?.includeOverlay ?? true

    // Validate against path traversal upfront
    const rawTarget = this.bundledFiles
      ? path.posix.resolve(this.templateRoot, safeRel)
      : path.resolve(this.templateRoot, safeRel)
    const resolvedDirect = this.assertWithinRoot(rawTarget, relativePath)

    if (this.hasUpstreamLayout()) {
      // Backward-compatible virtual paths mapped to upstream/ + overlay/
      const agentMatch = /^agents\/([a-z0-9-]+)\.md$/.exec(safeRel)
      if (agentMatch && SUBAGENT_SET.has(agentMatch[1]!)) {
        return this.loadSubagentTemplate(agentMatch[1] as SubagentName, options)
      }

      const skillMatch = /^skills\/([a-z0-9-]+)\.md$/.exec(safeRel)
      if (skillMatch && SKILL_SET.has(skillMatch[1]!)) {
        return this.loadSkillTemplate(skillMatch[1] as SkillName, options)
      }

      const longGenreMatch = /^genre-styles\/long\/(.+\.md)$/.exec(safeRel)
      if (longGenreMatch) {
        return this.loadGenrePack("long", longGenreMatch[1]!)
      }

      const shortGenreMatch = /^genre-styles\/short\/(.+\.md)$/.exec(safeRel)
      if (shortGenreMatch) {
        return this.loadGenrePack("short", shortGenreMatch[1]!)
      }
    }

    const cacheKey = `direct::${resolvedDirect}`
    const cached = this.cache.get(cacheKey)
    if (cached) return cached

    const content = this.readCachedFile(resolvedDirect)
    const result: TemplateLoadResult = {
      path: resolvedDirect,
      content,
      attribution: "oh-story-claudecode (MIT)",
      overlayApplied: false,
    }
    if (includeOverlay) {
      this.cache.set(cacheKey, result)
    }
    return result
  }

  loadSubagentTemplate(name: SubagentName, options?: TemplateLoadOptions): TemplateLoadResult {
    const includeOverlay = options?.includeOverlay ?? true
    if (this.hasUpstreamLayout()) {
      const upstreamPath = this.joinPath(
        this.getUpstreamRoot(),
        "story-setup",
        "references",
        "templates",
        "agents",
        `${name}.md`,
      )
      const overlayPath = this.joinPath(this.getOverlayRoot(), "agents", `${name}.md`)
      return this.loadComposed(`agent::${name}`, upstreamPath, overlayPath, `overlay/agents/${name}.md`, includeOverlay)
    }
    return this.loadRelative(BUILTIN_SUBAGENTS[name].templateRelativePath, options)
  }

  loadSkillTemplate(name: SkillName, options?: TemplateLoadOptions): TemplateLoadResult {
    const includeOverlay = options?.includeOverlay ?? true
    if (this.hasUpstreamLayout()) {
      const upstreamPath = this.joinPath(this.getUpstreamRoot(), name, "SKILL.md")
      const overlayPath = this.joinPath(this.getOverlayRoot(), "skills", `${name}.md`)
      return this.loadComposed(`skill::${name}`, upstreamPath, overlayPath, `overlay/skills/${name}.md`, includeOverlay)
    }
    return this.loadRelative(BUILTIN_SKILLS[name].templateRelativePath, options)
  }

  loadGenrePack(format: BookFormat, genreName: string): TemplateLoadResult {
    const fallback = format === "long" ? "通用长篇.md" : "通用短篇.md"
    const fileName = genreName.endsWith(".md") ? genreName : `${genreName}.md`

    if (this.hasUpstreamLayout()) {
      const baseDir =
        format === "long"
          ? this.joinPath(this.getUpstreamRoot(), "story-long-write", "references", "genre-styles")
          : this.joinPath(this.getUpstreamRoot(), "story-short-write", "references", "genre-styles")
      const candidate = this.assertWithinRoot(this.joinPath(baseDir, fileName), fileName)
      const target = this.isFilePath(candidate) ? candidate : this.joinPath(baseDir, fallback)
      return this.loadComposed(`genre::${format}::${this.baseName(target)}`, target, null, undefined, false)
    }

    const folder = format === "long" ? "genre-styles/long" : "genre-styles/short"
    const candidate = this.assertWithinRoot(this.joinPath(this.templateRoot, folder, fileName), fileName)
    if (this.isFilePath(candidate)) {
      return this.loadRelative(this.joinPath(folder, fileName))
    }
    return this.loadRelative(this.joinPath(folder, fallback))
  }

  loadReference(referenceNameOrPath: string, options?: TemplateLoadOptions): TemplateLoadResult {
    const includeOverlay = options?.includeOverlay ?? true
    const cleanRef = referenceNameOrPath.replace(/^\/+/, "").replace(/\\/g, "/")

    if (!this.hasUpstreamLayout()) {
      return this.loadRelative(cleanRef, options)
    }

    const upstreamRoot = this.getUpstreamRoot()
    let resolvedUpstream: string | null = null

    // 1. Direct relative path under upstream/
    const directCandidate = this.assertWithinRoot(this.joinPath(upstreamRoot, cleanRef), referenceNameOrPath)
    if (this.isFilePath(directCandidate)) {
      resolvedUpstream = directCandidate
    } else {
      // 2. Search canonical reference directories by filename
      const baseName = cleanRef.endsWith(".md") ? cleanRef : `${cleanRef}.md`
      for (const relDir of REFERENCE_SEARCH_DIRS) {
        const candidate = this.assertWithinRoot(this.joinPath(upstreamRoot, relDir, baseName), referenceNameOrPath)
        if (this.isFilePath(candidate)) {
          resolvedUpstream = candidate
          break
        }
      }
    }

    if (!resolvedUpstream) {
      throw new Error(`Upstream reference file not found: ${referenceNameOrPath}`)
    }

    const baseName = this.baseName(resolvedUpstream)
    const overlayCandidate = this.joinPath(this.getOverlayRoot(), "references", baseName)
    return this.loadComposed(
      `ref::${resolvedUpstream}`,
      resolvedUpstream,
      overlayCandidate,
      `overlay/references/${baseName}`,
      includeOverlay,
    )
  }

  /**
   * Exposes all 13 built-in oh-story skills composed with OpenTrope's Tavern overlay
   * for direct discovery by `@opencode/core` skill registration (`ConfigSkillPlugin` /
   * `OpenTropeStoryPlugin`), enabling native `/story-*` slash commands out of the box.
   */
  listBuiltinSkillFiles(options?: TemplateLoadOptions): BuiltinSkillFileEntry[] {
    const includeOverlay = options?.includeOverlay ?? true
    const entries: BuiltinSkillFileEntry[] = []
    for (const def of listSkillDefinitions()) {
      const loaded = this.loadSkillTemplate(def.name, options)
      const parsed = splitFrontmatter(loaded.content)
      if (this.isBundled()) {
        const virtualFiles = this.collectBundledSkillFiles(def.name, includeOverlay)
        entries.push({
          id: def.name,
          name: def.name,
          description: parsed.description || def.summary,
          filePath: `skill://${def.name}/SKILL.md`,
          skillDir: `skill://${def.name}`,
          ...(loaded.overlayPath ? { overlayPath: loaded.overlayPath } : {}),
          bundled: true,
          ...(virtualFiles ? { virtualFiles } : {}),
          content: loaded.content,
          body: parsed.body,
          attribution: loaded.attribution,
        })
        continue
      }
      entries.push({
        id: def.name,
        name: def.name,
        description: parsed.description || def.summary,
        filePath: loaded.upstreamPath ?? loaded.path,
        skillDir: path.dirname(loaded.upstreamPath ?? loaded.path),
        ...(loaded.overlayPath ? { overlayPath: loaded.overlayPath } : {}),
        content: loaded.content,
        body: parsed.body,
        attribution: loaded.attribution,
      })
    }
    return entries
  }

  getUpstreamManifest(): UpstreamManifestSummary | null {
    const manifestPath = this.joinPath(this.getUpstreamRoot(), "manifest.json")
    if (!this.isFilePath(manifestPath)) return null
    return JSON.parse(this.readCachedFile(manifestPath)) as UpstreamManifestSummary
  }

  getOverlayManifest(): OverlayManifestSummary | null {
    const manifestPath = this.joinPath(this.getOverlayRoot(), "overlay-manifest.json")
    if (!this.isFilePath(manifestPath)) return null
    return JSON.parse(this.readCachedFile(manifestPath)) as OverlayManifestSummary
  }

  listAvailableTemplates(): TemplateCatalog {
    if (this.hasUpstreamLayout()) {
      const upstreamRoot = this.getUpstreamRoot()
      const agents = this.listMarkdownFilesInDir(
        this.joinPath(upstreamRoot, "story-setup", "references", "templates", "agents"),
      )
      const skills = listSkillDefinitions()
        .filter((def) => this.isFilePath(this.joinPath(upstreamRoot, def.name, "SKILL.md")))
        .map((def) => `${def.name}.md`)
        .sort()
      const longGenres = this.listMarkdownFilesInDir(
        this.joinPath(upstreamRoot, "story-long-write", "references", "genre-styles"),
      )
      const shortGenres = this.listMarkdownFilesInDir(
        this.joinPath(upstreamRoot, "story-short-write", "references", "genre-styles"),
      )

      const refSet = new Set<string>()
      for (const relDir of REFERENCE_SEARCH_DIRS) {
        for (const file of this.listMarkdownFilesInDir(this.joinPath(upstreamRoot, relDir))) {
          refSet.add(file)
        }
      }

      return {
        agents,
        skills,
        longGenres,
        shortGenres,
        references: [...refSet].sort(),
      }
    }

    return {
      agents: this.listMarkdownFilesInDir(this.joinPath(this.templateRoot, "agents")),
      skills: this.listMarkdownFilesInDir(this.joinPath(this.templateRoot, "skills")),
      longGenres: this.listMarkdownFilesInDir(this.joinPath(this.templateRoot, "genre-styles/long")),
      shortGenres: this.listMarkdownFilesInDir(this.joinPath(this.templateRoot, "genre-styles/short")),
      references: [],
    }
  }

  clearCache(): void {
    this.cache.clear()
  }
}

/**
 * Convenience helper for `@opencode/core` builtin skill discovery without manually
 * constructing a `TemplateLoader` instance.
 */
export function listBuiltinSkillFiles(
  templateRoot?: string,
  options?: TemplateLoadOptions,
  loaderOptions?: TemplateLoaderOptions,
): BuiltinSkillFileEntry[] {
  return new TemplateLoader(templateRoot, loaderOptions).listBuiltinSkillFiles(options)
}

/**
 * Convenience helper listing all 7 built-in subagent composed templates.
 */
export function listBuiltinSubagentTemplates(
  templateRoot?: string,
  options?: TemplateLoadOptions,
  loaderOptions?: TemplateLoaderOptions,
): Array<{ name: SubagentName; template: TemplateLoadResult }> {
  const loader = new TemplateLoader(templateRoot, loaderOptions)
  return listSubagentDefinitions().map((def) => ({
    name: def.name,
    template: loader.loadSubagentTemplate(def.name, options),
  }))
}
