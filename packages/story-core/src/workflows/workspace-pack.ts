/**
 * @opentrope/story-core — OpenTrope Workspace Pack / Unpack (`.otpack`)
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Packages OpenTrope workspaces into portable, standards-compliant `.otpack` ZIP
 * archives at three levels (`share`, `manuscript`, `full`) with strict stripping
 * of credentials, provider configs, model slots, session data, draft history,
 * and absolute filesystem paths; unpacks with zip-slip, cap, SHA-256, conflict,
 * and SQLite state restoration safeguards.
 */

import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { StoryStateStore, type VariableTree } from "@opentrope/story-state"
import pkg from "../../package.json"
import { sanitizeFileSegment } from "../pipeline/stream-to-disk.ts"
import {
  DEFAULT_ZIP_MAX_ENTRY_BYTES,
  DEFAULT_ZIP_MAX_FILES,
  DEFAULT_ZIP_MAX_TOTAL_BYTES,
  ZipSecurityError,
  createZipArchive,
  readZipArchive,
  validateArchiveEntryPath,
  type ZipArchiveEntry,
  type ZipReadLimits,
} from "./zip-archive.ts"

export type PackLevel = "share" | "manuscript" | "full"

export const INITIAL_VARIABLES_ARCHIVE_PATH = ".opentrope/initial-variables.json" as const

export const POST_UNPACK_HUB_HINT =
  "Note: .otpack archives never include API keys or provider configuration. Run /hub (or edit opentrope.json) to configure your providers and model slots before writing." as const

const SHAREABLE_OPENTROPE_KEYS = new Set([
  "mode",
  "preset_bindings",
  "stream_to_disk",
  "settlement",
  "build_preset",
])

const ALLOWED_PRESET_BINDING_KEYS = new Set([
  "id",
  "provider_id",
  "model_glob",
  "preset",
  "overlay",
  "priority",
  "enabled",
])

const SENSITIVE_KEY_RE =
  /^(?:api[-_]?key|access[-_]?token|refresh[-_]?token|auth[-_]?token|bearer[-_]?token|token|secret|client[-_]?secret|password|passwd|authorization|auth[-_]?header|credentials?|private[-_]?key|x-api-key|x-auth-token)$/i

const SENSITIVE_HEADER_KEY_RE = /^(?:authorization|x-api-key|api-key|x-auth-token|cookie|set-cookie|proxy-authorization)$/i

const PATH_LIKE_FIELD_RE = /(?:^|_)(?:preset|path|file|filepath|dir|directory|root|cwd|basedir|outputpath)$/i

const WINDOWS_ABSOLUTE_PATH_RE = /^[A-Za-z]:[\\/]|^\\\\[^\\]+\\/
const POSIX_SYSTEM_ABSOLUTE_PATH_RE =
  /^\/(?:Users|home|root|var|tmp|private|opt|etc|mnt|Volumes|srv|usr|Library|Applications|data|workspace|proc|sys)\//

const IGNORED_FILENAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"])

const FORBIDDEN_UNPACK_PREFIXES = ["正文/.history/"]
const FORBIDDEN_UNPACK_PATHS = new Set([
  "manifest.json",
  "追踪/state.db-wal",
  "追踪/state.db-shm",
  "追踪/state.db-journal",
  ".opentrope/session-state.json",
])

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder("utf-8")

export interface PackManifestFileEntry {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

export interface PackManifest {
  readonly formatVersion: 1
  readonly opentropeVersion: string
  readonly level: PackLevel
  readonly createdAt: string
  readonly title: string
  readonly files: readonly PackManifestFileEntry[]
  readonly stripped: readonly string[]
}

export interface PackWorkspaceOptions {
  readonly workspaceDir: string
  readonly outPath?: string
  readonly level?: PackLevel
  readonly opentropeVersion?: string
  readonly now?: Date
}

export interface PackWorkspaceResult {
  readonly ok: true
  readonly workspaceDir: string
  readonly outPath: string
  readonly level: PackLevel
  readonly archiveBytes: number
  readonly manifest: PackManifest
}

export type UnpackLimits = ZipReadLimits

export type ConflictDecision = "overwrite" | "skip" | "overwrite_all" | "abort"

export interface UnpackWorkspaceOptions {
  readonly archivePath: string
  readonly targetDir: string
  readonly yes?: boolean
  readonly failOnConflict?: boolean
  readonly onConflict?: (relativePath: string) => Promise<ConflictDecision>
  readonly limits?: UnpackLimits
}

export interface UnpackWorkspaceResult {
  readonly ok: boolean
  readonly aborted?: boolean
  readonly archivePath: string
  readonly targetDir: string
  readonly manifest: PackManifest
  readonly extractedFiles: readonly string[]
  readonly overwrittenFiles: readonly string[]
  readonly skippedFiles: readonly string[]
  readonly conflicts: readonly string[]
  readonly stateRestored: boolean
  readonly initialVariablesSeeded: boolean
  readonly hint: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex")
}

function toPosixPath(relPath: string): string {
  return relPath.split(path.sep).join("/")
}

function isAbsoluteFsPath(value: string, strictPathField: boolean): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (WINDOWS_ABSOLUTE_PATH_RE.test(trimmed)) return true
  if (strictPathField) {
    return trimmed.startsWith("/")
  }
  return POSIX_SYSTEM_ABSOLUTE_PATH_RE.test(trimmed)
}

function relativizeIfInsideWorkspace(rawPath: string, workspaceDir: string): string | null {
  const resolvedRoot = path.resolve(workspaceDir)
  const resolvedTarget = path.resolve(rawPath)
  const directRel = path.relative(resolvedRoot, resolvedTarget)
  if (directRel && !directRel.startsWith("..") && !path.isAbsolute(directRel)) {
    return toPosixPath(directRel)
  }
  if (fs.existsSync(resolvedRoot) && fs.existsSync(resolvedTarget)) {
    const realRoot = fs.realpathSync(resolvedRoot)
    const realTarget = fs.realpathSync(resolvedTarget)
    const realRel = path.relative(realRoot, realTarget)
    if (realRel && !realRel.startsWith("..") && !path.isAbsolute(realRel)) {
      return toPosixPath(realRel)
    }
  }
  return null
}

/**
 * Strips `//` and `/* ... *\/` comments and trailing commas from JSONC text
 * while preserving string literals verbatim.
 */
function parseJsoncText(rawText: string): Record<string, unknown> {
  const strippedChars: string[] = []
  let inString = false
  let escaped = false
  let i = 0

  while (i < rawText.length) {
    const ch = rawText[i]
    const next = rawText[i + 1]

    if (inString) {
      strippedChars.push(ch)
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      i += 1
      continue
    }

    if (ch === '"') {
      inString = true
      strippedChars.push(ch)
      i += 1
      continue
    }

    if (ch === "/" && next === "/") {
      i += 2
      while (i < rawText.length && rawText[i] !== "\n") {
        i += 1
      }
      continue
    }

    if (ch === "/" && next === "*") {
      i += 2
      while (i < rawText.length - 1 && !(rawText[i] === "*" && rawText[i + 1] === "/")) {
        i += 1
      }
      i += 2
      continue
    }

    strippedChars.push(ch)
    i += 1
  }

  const withoutComments = strippedChars.join("")
  const withoutTrailingCommas = withoutComments.replace(/,\s*([}\]])/g, "$1")
  const parsed: unknown = JSON.parse(withoutTrailingCommas)
  if (!isPlainRecord(parsed)) {
    throw new Error("Expected JSON object")
  }
  return parsed
}

function sanitizeRecursiveValue(
  value: unknown,
  keyPath: string,
  workspaceDir: string,
  stripped: Set<string>,
  strictPathField = false,
): { readonly keep: boolean; readonly value: unknown } {
  if (typeof value === "string") {
    if (isAbsoluteFsPath(value, strictPathField)) {
      const rel = relativizeIfInsideWorkspace(value, workspaceDir)
      stripped.add(`absolute_path:${keyPath}`)
      if (rel !== null) return { keep: true, value: rel }
      return { keep: false, value: undefined }
    }
    return { keep: true, value }
  }

  if (Array.isArray(value)) {
    const nextArr: unknown[] = []
    for (let idx = 0; idx < value.length; idx += 1) {
      const res = sanitizeRecursiveValue(value[idx], `${keyPath}[${idx}]`, workspaceDir, stripped, strictPathField)
      if (res.keep) nextArr.push(res.value)
    }
    return { keep: true, value: nextArr }
  }

  if (!isPlainRecord(value)) {
    return { keep: true, value }
  }

  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    const childPath = keyPath ? `${keyPath}.${k}` : k
    if (SENSITIVE_KEY_RE.test(k)) {
      stripped.add(k)
      continue
    }
    if (k.toLowerCase() === "headers" && isPlainRecord(v)) {
      const safeHeaders: Record<string, unknown> = {}
      for (const [hk, hv] of Object.entries(v)) {
        if (SENSITIVE_HEADER_KEY_RE.test(hk.trim()) || SENSITIVE_KEY_RE.test(hk.trim())) {
          stripped.add(`headers.${hk}`)
          continue
        }
        const cleaned = sanitizeRecursiveValue(hv, `${childPath}.${hk}`, workspaceDir, stripped, false)
        if (cleaned.keep) safeHeaders[hk] = cleaned.value
      }
      if (Object.keys(safeHeaders).length > 0) out[k] = safeHeaders
      continue
    }

    const childStrictPath = PATH_LIKE_FIELD_RE.test(k)
    const cleaned = sanitizeRecursiveValue(v, childPath, workspaceDir, stripped, childStrictPath)
    if (cleaned.keep) out[k] = cleaned.value
  }

  return { keep: true, value: out }
}

/**
 * Sanitizes an `opentrope.json` / `opentrope.jsonc` object for packing:
 * keeps ONLY shareable `opentrope.*` keys (`mode`, `preset_bindings`, `stream_to_disk`,
 * `settlement`, `build_preset`) and strips providers, model slots, credentials, headers,
 * and absolute filesystem paths.
 */
export function sanitizeOpenTropeConfig(
  rawConfig: Record<string, unknown>,
  workspaceDir: string,
): { readonly sanitized: Record<string, unknown>; readonly stripped: string[] } {
  const stripped = new Set<string>()
  const sanitizedOpentrope: Record<string, unknown> = {}

  for (const [topKey, topVal] of Object.entries(rawConfig)) {
    if (topKey !== "opentrope") {
      stripped.add(topKey)
      continue
    }
    if (!isPlainRecord(topVal)) {
      stripped.add("opentrope")
      continue
    }

    for (const [otKey, otVal] of Object.entries(topVal)) {
      if (!SHAREABLE_OPENTROPE_KEYS.has(otKey)) {
        stripped.add(`opentrope.${otKey}`)
        continue
      }

      if (otKey === "preset_bindings") {
        if (!Array.isArray(otVal)) continue
        const safeBindings: Record<string, unknown>[] = []
        for (let idx = 0; idx < otVal.length; idx += 1) {
          const item = otVal[idx]
          if (!isPlainRecord(item)) continue
          const nextBinding: Record<string, unknown> = {}
          let droppedBinding = false

          for (const [bk, bv] of Object.entries(item)) {
            if (SENSITIVE_KEY_RE.test(bk) || bk.toLowerCase() === "headers") {
              stripped.add(bk)
              continue
            }
            if (!ALLOWED_PRESET_BINDING_KEYS.has(bk)) {
              stripped.add(`opentrope.preset_bindings[${idx}].${bk}`)
              continue
            }
            if (bk === "preset" && typeof bv === "string") {
              if (isAbsoluteFsPath(bv, true)) {
                const rel = relativizeIfInsideWorkspace(bv, workspaceDir)
                stripped.add(`absolute_path:opentrope.preset_bindings[${idx}].preset`)
                if (rel === null) {
                  droppedBinding = true
                  break
                }
                nextBinding[bk] = rel
                continue
              }
              nextBinding[bk] = bv
              continue
            }
            const cleaned = sanitizeRecursiveValue(
              bv,
              `opentrope.preset_bindings[${idx}].${bk}`,
              workspaceDir,
              stripped,
              false,
            )
            if (cleaned.keep) nextBinding[bk] = cleaned.value
          }

          if (!droppedBinding && typeof nextBinding.preset === "string" && nextBinding.preset.trim()) {
            safeBindings.push(nextBinding)
          }
        }
        sanitizedOpentrope.preset_bindings = safeBindings
        continue
      }

      const cleaned = sanitizeRecursiveValue(otVal, `opentrope.${otKey}`, workspaceDir, stripped, false)
      if (cleaned.keep) {
        sanitizedOpentrope[otKey] = cleaned.value
      }
    }
  }

  return {
    sanitized: { opentrope: sanitizedOpentrope },
    stripped: [...stripped].sort(),
  }
}

/**
 * Sanitizes `.opentrope/overlays.json` or `.opentrope/xbgetvar-map.json` before archiving,
 * removing any secret fields and relativizing or dropping absolute filesystem paths.
 */
export function sanitizeWorkspaceJsonSidecar(
  sidecarName: "overlays.json" | "xbgetvar-map.json",
  rawDoc: Record<string, unknown>,
  workspaceDir: string,
): { readonly sanitized: Record<string, unknown>; readonly stripped: string[] } {
  const stripped = new Set<string>()

  if (sidecarName === "xbgetvar-map.json") {
    const sanitizeMapEntries = (
      entriesObj: Record<string, unknown>,
      prefix: string,
    ): Record<string, unknown> => {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(entriesObj)) {
        const keyPath = `${prefix}.${k}`
        if (SENSITIVE_KEY_RE.test(k)) {
          stripped.add(k)
          continue
        }
        if (typeof v === "string") {
          if (v.trim().startsWith("file:")) {
            const rawFileTarget = v.trim().slice("file:".length).trim()
            if (isAbsoluteFsPath(rawFileTarget, true)) {
              const rel = relativizeIfInsideWorkspace(rawFileTarget, workspaceDir)
              stripped.add(`absolute_path:${keyPath}`)
              if (rel !== null) out[k] = `file:${rel}`
              continue
            }
            out[k] = v
            continue
          }
          if (isAbsoluteFsPath(v, false)) {
            const rel = relativizeIfInsideWorkspace(v, workspaceDir)
            stripped.add(`absolute_path:${keyPath}`)
            if (rel !== null) out[k] = rel
            continue
          }
          out[k] = v
          continue
        }
        if (isPlainRecord(v) && v.source === "file" && typeof v.path === "string") {
          if (isAbsoluteFsPath(v.path, true)) {
            const rel = relativizeIfInsideWorkspace(v.path, workspaceDir)
            stripped.add(`absolute_path:${keyPath}.path`)
            if (rel !== null) out[k] = { ...v, path: rel }
            continue
          }
          out[k] = v
          continue
        }
        const cleaned = sanitizeRecursiveValue(v, keyPath, workspaceDir, stripped, false)
        if (cleaned.keep) out[k] = cleaned.value
      }
      return out
    }

    if (isPlainRecord(rawDoc.mappings)) {
      const next: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(rawDoc)) {
        if (k === "mappings") {
          next.mappings = sanitizeMapEntries(rawDoc.mappings, "xbgetvar-map.mappings")
          continue
        }
        if (SENSITIVE_KEY_RE.test(k)) {
          stripped.add(k)
          continue
        }
        const cleaned = sanitizeRecursiveValue(v, `xbgetvar-map.${k}`, workspaceDir, stripped, false)
        if (cleaned.keep) next[k] = cleaned.value
      }
      return { sanitized: next, stripped: [...stripped].sort() }
    }

    return {
      sanitized: sanitizeMapEntries(rawDoc, "xbgetvar-map"),
      stripped: [...stripped].sort(),
    }
  }

  const cleaned = sanitizeRecursiveValue(rawDoc, "overlays", workspaceDir, stripped, false)
  return {
    sanitized: isPlainRecord(cleaned.value) ? cleaned.value : {},
    stripped: [...stripped].sort(),
  }
}

function inferWorkspaceTitle(workspaceDir: string): string {
  const projectJsonPath = path.join(workspaceDir, ".opentrope", "project.json")
  if (fs.existsSync(projectJsonPath)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(projectJsonPath, "utf-8"))
      if (isPlainRecord(parsed) && typeof parsed.title === "string" && parsed.title.trim()) {
        return parsed.title.trim()
      }
    } catch {
      // Fall through to markdown / dirname inference
    }
  }

  const genrePath = path.join(workspaceDir, "设定", "题材定位.md")
  if (fs.existsSync(genrePath)) {
    try {
      const firstLine = fs.readFileSync(genrePath, "utf-8").split(/\r?\n/, 1)[0] ?? ""
      const titleMatch = /《([^》]+)》/.exec(firstLine)
      if (titleMatch?.[1]?.trim()) return titleMatch[1].trim()
    } catch {
      // Fall through to dirname
    }
  }

  return path.basename(path.resolve(workspaceDir)) || "opentrope-workspace"
}

function walkRegularFiles(
  rootDir: string,
  relSubdir: string,
  options: {
    readonly excludeAbsPaths: ReadonlySet<string>
    readonly skipRelativePrefixes?: readonly string[]
    readonly skipExactRelativePaths?: ReadonlySet<string>
    readonly onSkippedPrefix?: (prefix: string) => void
  },
): Array<{ readonly relPath: string; readonly absPath: string }> {
  const startAbs = path.join(rootDir, relSubdir)
  if (!fs.existsSync(startAbs)) return []

  const stat = fs.lstatSync(startAbs)
  if (stat.isSymbolicLink() || !stat.isDirectory()) return []

  const collected: Array<{ readonly relPath: string; readonly absPath: string }> = []

  const visit = (absDir: string, relDir: string) => {
    const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (IGNORED_FILENAMES.has(entry.name)) continue
      if (entry.name.includes(".tmp-")) continue

      const absChild = path.join(absDir, entry.name)
      const relChild = relDir ? `${relDir}/${entry.name}` : entry.name

      if (options.excludeAbsPaths.has(path.resolve(absChild))) continue

      const childStat = fs.lstatSync(absChild)
      if (childStat.isSymbolicLink()) continue

      if (childStat.isDirectory()) {
        const dirPrefix = `${relChild}/`
        const skippedPrefix = options.skipRelativePrefixes?.find((p) => dirPrefix === p || dirPrefix.startsWith(p))
        if (skippedPrefix) {
          options.onSkippedPrefix?.(skippedPrefix)
          continue
        }
        visit(absChild, relChild)
        continue
      }

      if (!childStat.isFile()) continue
      if (options.skipExactRelativePaths?.has(relChild)) continue
      if (options.skipRelativePrefixes?.some((p) => relChild.startsWith(p))) continue

      collected.push({ relPath: relChild, absPath: absChild })
    }
  }

  visit(startAbs, toPosixPath(relSubdir))
  return collected
}

function readEarliestVariablesForPack(workspaceDir: string): VariableTree | null {
  const dbPath = path.join(workspaceDir, "追踪", "state.db")
  if (fs.existsSync(dbPath)) {
    const store = new StoryStateStore({ projectRoot: workspaceDir, autoSyncFiles: false })
    try {
      return store.getEarliestVariables()
    } finally {
      store.close()
    }
  }

  const varsJsonPath = path.join(workspaceDir, "追踪", "variables.current.json")
  if (fs.existsSync(varsJsonPath)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(varsJsonPath, "utf-8"))
      if (isPlainRecord(parsed)) return parsed as VariableTree
    } catch {
      // Fall through
    }
  }

  const existingTemplatePath = path.join(workspaceDir, INITIAL_VARIABLES_ARCHIVE_PATH)
  if (fs.existsSync(existingTemplatePath)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(existingTemplatePath, "utf-8"))
      if (isPlainRecord(parsed)) return parsed as VariableTree
    } catch {
      // Ignore malformed template
    }
  }

  return null
}

function exportCleanStateDbBytes(workspaceDir: string): Uint8Array | null {
  const dbPath = path.join(workspaceDir, "追踪", "state.db")
  if (!fs.existsSync(dbPath)) return null

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-pack-db-"))
  const snapshotPath = path.join(tempDir, "state.db")
  const store = new StoryStateStore({ projectRoot: workspaceDir, autoSyncFiles: false })
  try {
    store.exportSnapshotToFile(snapshotPath)
  } finally {
    store.close()
  }

  try {
    return new Uint8Array(fs.readFileSync(snapshotPath))
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

export function resolveDefaultPackOutPath(workspaceDir: string, cwd: string = process.cwd()): string {
  const title = inferWorkspaceTitle(workspaceDir)
  const stem = sanitizeFileSegment(title) || "opentrope-workspace"
  const fileName = stem.toLowerCase().endsWith(".otpack") ? stem : `${stem}.otpack`
  return path.resolve(cwd, fileName)
}

/**
 * Packs an OpenTrope workspace into a portable `.otpack` ZIP file with `manifest.json`
 * and strict stripping of credentials, provider configs, model slots, session data,
 * draft `.history/`, and absolute filesystem paths.
 */
export async function packWorkspace(options: PackWorkspaceOptions): Promise<PackWorkspaceResult> {
  const workspaceDir = path.resolve(options.workspaceDir)
  if (!fs.existsSync(workspaceDir) || !fs.statSync(workspaceDir).isDirectory()) {
    throw new Error(`Workspace directory not found: ${workspaceDir}`)
  }

  const level: PackLevel = options.level ?? "share"
  const outPath = path.resolve(options.outPath ?? resolveDefaultPackOutPath(workspaceDir))
  const now = options.now ?? new Date()
  const title = inferWorkspaceTitle(workspaceDir)
  const opentropeVersion = options.opentropeVersion?.trim() || pkg.version

  const excludeAbsPaths = new Set<string>([outPath])
  const strippedSet = new Set<string>()
  const fileMap = new Map<string, Uint8Array>()

  const addFile = (relPath: string, data: Uint8Array) => {
    const safeRel = validateArchiveEntryPath(relPath)
    fileMap.set(safeRel, data)
  }

  // 1. Settings (`设定/**`) & Outlines (`大纲/**`) — always included in all levels
  for (const dirName of ["设定", "大纲"]) {
    const files = walkRegularFiles(workspaceDir, dirName, { excludeAbsPaths })
    for (const item of files) {
      addFile(item.relPath, new Uint8Array(fs.readFileSync(item.absPath)))
    }
  }

  // Support short-story root files if present
  for (const shortFile of ["设定.md", "小节大纲.md"]) {
    const abs = path.join(workspaceDir, shortFile)
    if (fs.existsSync(abs) && fs.lstatSync(abs).isFile() && !excludeAbsPaths.has(path.resolve(abs))) {
      addFile(shortFile, new Uint8Array(fs.readFileSync(abs)))
    }
  }

  // 2. Sanitized `opentrope.json` (from `opentrope.json` or `opentrope.jsonc`)
  const jsonCfgPath = path.join(workspaceDir, "opentrope.json")
  const jsoncCfgPath = path.join(workspaceDir, "opentrope.jsonc")
  const cfgPath = fs.existsSync(jsonCfgPath) ? jsonCfgPath : fs.existsSync(jsoncCfgPath) ? jsoncCfgPath : null
  if (cfgPath) {
    const parsedCfg = parseJsoncText(fs.readFileSync(cfgPath, "utf-8"))
    const sanitized = sanitizeOpenTropeConfig(parsedCfg, workspaceDir)
    for (const item of sanitized.stripped) strippedSet.add(item)
    addFile("opentrope.json", textEncoder.encode(`${JSON.stringify(sanitized.sanitized, null, 2)}\n`))
  }

  // 3. Shareable `.opentrope/` sidecars (`overlays.json`, `xbgetvar-map.json`)
  for (const sidecar of ["overlays.json", "xbgetvar-map.json"] as const) {
    const sidecarPath = path.join(workspaceDir, ".opentrope", sidecar)
    if (!fs.existsSync(sidecarPath) || !fs.lstatSync(sidecarPath).isFile()) continue
    const parsedSidecar: unknown = JSON.parse(fs.readFileSync(sidecarPath, "utf-8"))
    if (!isPlainRecord(parsedSidecar)) continue
    const sanitized = sanitizeWorkspaceJsonSidecar(sidecar, parsedSidecar, workspaceDir)
    for (const item of sanitized.stripped) strippedSet.add(item)
    addFile(`.opentrope/${sidecar}`, textEncoder.encode(`${JSON.stringify(sanitized.sanitized, null, 2)}\n`))
  }

  // Record excluded session files in manifest.stripped if present
  if (
    fs.existsSync(path.join(workspaceDir, ".opentrope", "session-state.json")) ||
    fs.existsSync(path.join(workspaceDir, ".opentrope", "sessions"))
  ) {
    strippedSet.add("sessions")
  }

  // 4. Initial variable template exported from earliest variable state
  const earliestVars = readEarliestVariablesForPack(workspaceDir)
  if (earliestVars) {
    addFile(INITIAL_VARIABLES_ARCHIVE_PATH, textEncoder.encode(`${JSON.stringify(earliestVars, null, 2)}\n`))
  }

  // 5. Manuscript (`正文/**`, ALWAYS excluding `正文/.history/**`)
  const manuscriptDir = path.join(workspaceDir, "正文")
  const shortManuscript = path.join(workspaceDir, "正文.md")
  if (level === "manuscript" || level === "full") {
    const manuscriptFiles = walkRegularFiles(workspaceDir, "正文", {
      excludeAbsPaths,
      skipRelativePrefixes: ["正文/.history/"],
      onSkippedPrefix: (prefix) => strippedSet.add(prefix),
    })
    for (const item of manuscriptFiles) {
      addFile(item.relPath, new Uint8Array(fs.readFileSync(item.absPath)))
    }
    if (
      fs.existsSync(shortManuscript) &&
      fs.lstatSync(shortManuscript).isFile() &&
      !excludeAbsPaths.has(path.resolve(shortManuscript))
    ) {
      addFile("正文.md", new Uint8Array(fs.readFileSync(shortManuscript)))
    }
  } else {
    if (fs.existsSync(manuscriptDir) || fs.existsSync(shortManuscript)) {
      strippedSet.add("正文/")
    }
    if (fs.existsSync(path.join(manuscriptDir, ".history"))) {
      strippedSet.add("正文/.history/")
    }
  }

  // 6. Full backup tracking state (`追踪/**` with clean `VACUUM INTO` snapshot of `追踪/state.db`)
  const trackingDir = path.join(workspaceDir, "追踪")
  if (level === "full") {
    const dbBytes = exportCleanStateDbBytes(workspaceDir)
    if (dbBytes) {
      addFile("追踪/state.db", dbBytes)
    }
    const trackingFiles = walkRegularFiles(workspaceDir, "追踪", {
      excludeAbsPaths,
      skipExactRelativePaths: new Set([
        "追踪/state.db",
        "追踪/state.db-wal",
        "追踪/state.db-shm",
        "追踪/state.db-journal",
      ]),
    })
    for (const item of trackingFiles) {
      addFile(item.relPath, new Uint8Array(fs.readFileSync(item.absPath)))
    }
  } else if (fs.existsSync(trackingDir)) {
    strippedSet.add("追踪/")
  }

  // 7. Build deterministic manifest + ZIP bytes
  const sortedPaths = [...fileMap.keys()].sort((a, b) => a.localeCompare(b))
  const manifestFiles: PackManifestFileEntry[] = sortedPaths.map((relPath) => {
    const bytes = fileMap.get(relPath)!
    return {
      path: relPath,
      size: bytes.byteLength,
      sha256: sha256Hex(bytes),
    }
  })

  const manifest: PackManifest = {
    formatVersion: 1,
    opentropeVersion,
    level,
    createdAt: now.toISOString(),
    title,
    files: manifestFiles,
    stripped: [...strippedSet].sort(),
  }

  const manifestBytes = textEncoder.encode(`${JSON.stringify(manifest, null, 2)}\n`)
  const zipEntries: ZipArchiveEntry[] = [
    { name: "manifest.json", data: manifestBytes, mtime: now },
    ...sortedPaths.map((relPath) => ({
      name: relPath,
      data: fileMap.get(relPath)!,
      mtime: now,
    })),
  ]

  const archiveBuffer = createZipArchive(zipEntries)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  await Bun.write(outPath, archiveBuffer)

  return {
    ok: true,
    workspaceDir,
    outPath,
    level,
    archiveBytes: archiveBuffer.byteLength,
    manifest,
  }
}

function parseAndValidateManifest(rawBytes: Uint8Array): PackManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(textDecoder.decode(rawBytes))
  } catch (err) {
    throw new ZipSecurityError(
      "INVALID_ARCHIVE",
      `Invalid manifest.json in archive: ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  if (!isPlainRecord(parsed)) {
    throw new ZipSecurityError("INVALID_ARCHIVE", "manifest.json must be a JSON object")
  }
  if (parsed.formatVersion !== 1) {
    throw new ZipSecurityError(
      "UNSUPPORTED_FEATURE",
      `Unsupported .otpack formatVersion: ${String(parsed.formatVersion)}`,
    )
  }
  const level = parsed.level
  if (level !== "share" && level !== "manuscript" && level !== "full") {
    throw new ZipSecurityError("INVALID_ARCHIVE", `Invalid pack level in manifest.json: ${String(level)}`)
  }
  if (typeof parsed.opentropeVersion !== "string" || typeof parsed.createdAt !== "string" || typeof parsed.title !== "string") {
    throw new ZipSecurityError("INVALID_ARCHIVE", "manifest.json missing required metadata fields")
  }
  if (!Array.isArray(parsed.files) || !Array.isArray(parsed.stripped)) {
    throw new ZipSecurityError("INVALID_ARCHIVE", "manifest.json missing files or stripped arrays")
  }

  const seenPaths = new Set<string>()
  const files: PackManifestFileEntry[] = []

  for (const item of parsed.files) {
    if (!isPlainRecord(item)) {
      throw new ZipSecurityError("INVALID_ARCHIVE", "manifest.json contains malformed file entry")
    }
    if (typeof item.path !== "string" || typeof item.size !== "number" || typeof item.sha256 !== "string") {
      throw new ZipSecurityError("INVALID_ARCHIVE", "manifest.json file entry requires path, size, and sha256")
    }
    if (!Number.isInteger(item.size) || item.size < 0) {
      throw new ZipSecurityError("INVALID_ARCHIVE", `Invalid file size in manifest.json for "${item.path}"`)
    }
    if (!/^[a-f0-9]{64}$/i.test(item.sha256)) {
      throw new ZipSecurityError("INVALID_ARCHIVE", `Invalid sha256 digest in manifest.json for "${item.path}"`)
    }

    const safePath = validateArchiveEntryPath(item.path)
    if (FORBIDDEN_UNPACK_PATHS.has(safePath) || FORBIDDEN_UNPACK_PREFIXES.some((p) => safePath.startsWith(p))) {
      throw new ZipSecurityError("UNSAFE_PATH", `Forbidden path in manifest.json: ${safePath}`)
    }
    if (seenPaths.has(safePath)) {
      throw new ZipSecurityError("DUPLICATE_ENTRY", `Duplicate path in manifest.json: ${safePath}`)
    }
    seenPaths.add(safePath)

    files.push({
      path: safePath,
      size: item.size,
      sha256: item.sha256.toLowerCase(),
    })
  }

  const stripped = parsed.stripped.filter((s): s is string => typeof s === "string")

  return {
    formatVersion: 1,
    opentropeVersion: parsed.opentropeVersion,
    level,
    createdAt: parsed.createdAt,
    title: parsed.title,
    files,
    stripped,
  }
}

function readAndVerifyPackArchive(
  archivePath: string,
  limits?: UnpackLimits,
): { readonly manifest: PackManifest; readonly payloads: ReadonlyMap<string, Uint8Array> } {
  const absArchive = path.resolve(archivePath)
  if (!fs.existsSync(absArchive) || !fs.statSync(absArchive).isFile()) {
    throw new Error(`Pack archive not found: ${absArchive}`)
  }

  const maxFiles = limits?.maxFiles ?? DEFAULT_ZIP_MAX_FILES
  const maxTotalBytes = limits?.maxTotalBytes ?? DEFAULT_ZIP_MAX_TOTAL_BYTES
  const maxEntryBytes = limits?.maxEntryBytes ?? DEFAULT_ZIP_MAX_ENTRY_BYTES

  const archiveBytes = new Uint8Array(fs.readFileSync(absArchive))
  // Allow +1 entry in ZIP reader to account for manifest.json alongside up to maxFiles payload entries
  const entries = readZipArchive(archiveBytes, {
    maxFiles: maxFiles + 1,
    maxTotalBytes: maxTotalBytes + 2 * 1024 * 1024,
    maxEntryBytes,
  })

  const entryMap = new Map<string, Uint8Array>()
  for (const entry of entries) {
    entryMap.set(entry.name, entry.data)
  }

  const manifestBytes = entryMap.get("manifest.json")
  if (!manifestBytes) {
    throw new ZipSecurityError("INVALID_ARCHIVE", "Archive is missing required manifest.json")
  }
  const manifest = parseAndValidateManifest(manifestBytes)

  if (manifest.files.length > maxFiles) {
    throw new ZipSecurityError(
      "TOO_MANY_FILES",
      `Manifest declares ${manifest.files.length} files, exceeding cap of ${maxFiles}`,
    )
  }

  const manifestPathSet = new Set(manifest.files.map((f) => f.path))
  for (const zipName of entryMap.keys()) {
    if (zipName === "manifest.json") continue
    if (!manifestPathSet.has(zipName)) {
      throw new ZipSecurityError(
        "INVALID_ARCHIVE",
        `Archive contains unexpected file not listed in manifest.json: ${zipName}`,
      )
    }
  }

  const payloads = new Map<string, Uint8Array>()
  let totalPayloadBytes = 0

  for (const fileEntry of manifest.files) {
    const data = entryMap.get(fileEntry.path)
    if (!data) {
      throw new ZipSecurityError(
        "INVALID_ARCHIVE",
        `Archive is missing file listed in manifest.json: ${fileEntry.path}`,
      )
    }
    if (data.byteLength > maxEntryBytes) {
      throw new ZipSecurityError(
        "SIZE_LIMIT_EXCEEDED",
        `Entry "${fileEntry.path}" (${data.byteLength} bytes) exceeds cap of ${maxEntryBytes} bytes`,
      )
    }
    totalPayloadBytes += data.byteLength
    if (totalPayloadBytes > maxTotalBytes) {
      throw new ZipSecurityError(
        "SIZE_LIMIT_EXCEEDED",
        `Archive payload size (${totalPayloadBytes} bytes) exceeds cap of ${maxTotalBytes} bytes`,
      )
    }
    if (data.byteLength !== fileEntry.size) {
      throw new ZipSecurityError(
        "CRC_MISMATCH",
        `Size mismatch for "${fileEntry.path}": manifest declares ${fileEntry.size}, actual ${data.byteLength}`,
      )
    }
    const actualSha = sha256Hex(data)
    if (actualSha !== fileEntry.sha256) {
      throw new ZipSecurityError(
        "CRC_MISMATCH",
        `SHA-256 verification failed for "${fileEntry.path}": expected ${fileEntry.sha256}, got ${actualSha}`,
      )
    }
    payloads.set(fileEntry.path, data)
  }

  return { manifest, payloads }
}

/**
 * Inspects and cryptographically verifies an `.otpack` archive without extracting to disk.
 */
export function inspectPackArchive(archivePath: string, limits?: UnpackLimits): PackManifest {
  return readAndVerifyPackArchive(archivePath, limits).manifest
}

function resolveContainedTargetPath(targetDir: string, relativePosixPath: string): string {
  const root = path.resolve(targetDir)
  const resolved = path.resolve(root, ...relativePosixPath.split("/"))
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new ZipSecurityError("UNSAFE_PATH", `Resolved path escapes target directory: ${relativePosixPath}`)
  }
  return resolved
}

/**
 * Verifies and unpacks an `.otpack` archive into `targetDir` with full zip-slip protection,
 * size/count caps, SHA-256 verification, conflict prompting/reporting, and state restoration.
 */
export async function unpackWorkspace(options: UnpackWorkspaceOptions): Promise<UnpackWorkspaceResult> {
  const archivePath = path.resolve(options.archivePath)
  const targetDir = path.resolve(options.targetDir)

  // Verify entire archive in memory BEFORE touching targetDir
  const { manifest, payloads } = readAndVerifyPackArchive(archivePath, options.limits)

  const conflicts: string[] = []
  const targetPathByRel = new Map<string, string>()

  for (const fileEntry of manifest.files) {
    const absTarget = resolveContainedTargetPath(targetDir, fileEntry.path)
    targetPathByRel.set(fileEntry.path, absTarget)
    if (fs.existsSync(absTarget)) {
      conflicts.push(fileEntry.path)
    }
  }

  const writeSet = new Set<string>()
  const overwrittenFiles: string[] = []
  const skippedFiles: string[] = []
  const conflictSet = new Set(conflicts)

  if (conflicts.length > 0) {
    if (options.yes === true) {
      for (const fileEntry of manifest.files) {
        writeSet.add(fileEntry.path)
        if (conflictSet.has(fileEntry.path)) overwrittenFiles.push(fileEntry.path)
      }
    } else if (options.failOnConflict === true || !options.onConflict) {
      return {
        ok: false,
        archivePath,
        targetDir,
        manifest,
        extractedFiles: [],
        overwrittenFiles: [],
        skippedFiles: [],
        conflicts,
        stateRestored: false,
        initialVariablesSeeded: false,
        hint: POST_UNPACK_HUB_HINT,
      }
    } else {
      let overwriteAll = false
      for (const fileEntry of manifest.files) {
        if (!conflictSet.has(fileEntry.path)) {
          writeSet.add(fileEntry.path)
          continue
        }
        if (overwriteAll) {
          writeSet.add(fileEntry.path)
          overwrittenFiles.push(fileEntry.path)
          continue
        }
        const decision = await options.onConflict(fileEntry.path)
        if (decision === "abort") {
          return {
            ok: false,
            aborted: true,
            archivePath,
            targetDir,
            manifest,
            extractedFiles: [],
            overwrittenFiles: [],
            skippedFiles: [],
            conflicts,
            stateRestored: false,
            initialVariablesSeeded: false,
            hint: POST_UNPACK_HUB_HINT,
          }
        }
        if (decision === "overwrite_all") {
          overwriteAll = true
          writeSet.add(fileEntry.path)
          overwrittenFiles.push(fileEntry.path)
          continue
        }
        if (decision === "overwrite") {
          writeSet.add(fileEntry.path)
          overwrittenFiles.push(fileEntry.path)
          continue
        }
        skippedFiles.push(fileEntry.path)
      }
    }
  } else {
    for (const fileEntry of manifest.files) {
      writeSet.add(fileEntry.path)
    }
  }

  fs.mkdirSync(targetDir, { recursive: true })

  // Remove stale SQLite WAL/SHM sidecars before replacing `追踪/state.db`
  const restoringStateDb = writeSet.has("追踪/state.db")
  if (restoringStateDb) {
    const dbTarget = targetPathByRel.get("追踪/state.db")!
    for (const sidecar of [`${dbTarget}-wal`, `${dbTarget}-shm`, `${dbTarget}-journal`]) {
      if (fs.existsSync(sidecar)) {
        fs.rmSync(sidecar, { force: true })
      }
    }
  }

  const extractedFiles: string[] = []
  for (const fileEntry of manifest.files) {
    if (!writeSet.has(fileEntry.path)) continue
    const absTarget = targetPathByRel.get(fileEntry.path)!
    fs.mkdirSync(path.dirname(absTarget), { recursive: true })
    await Bun.write(absTarget, payloads.get(fileEntry.path)!)
    extractedFiles.push(fileEntry.path)
  }

  let stateRestored = false
  let initialVariablesSeeded = false

  if (restoringStateDb) {
    const store = new StoryStateStore({ projectRoot: targetDir, autoSyncFiles: false })
    try {
      store.syncDerivedViews()
      stateRestored = true
    } finally {
      store.close()
    }
  } else if (manifest.level !== "full" && writeSet.has(INITIAL_VARIABLES_ARCHIVE_PATH)) {
    const targetDbPath = path.join(targetDir, "追踪", "state.db")
    if (!fs.existsSync(targetDbPath)) {
      const templateBytes = payloads.get(INITIAL_VARIABLES_ARCHIVE_PATH)
      if (templateBytes) {
        const parsedTemplate: unknown = JSON.parse(textDecoder.decode(templateBytes))
        if (isPlainRecord(parsedTemplate)) {
          const store = new StoryStateStore({
            projectRoot: targetDir,
            initialVariables: parsedTemplate as VariableTree,
            autoSyncFiles: true,
          })
          store.close()
          initialVariablesSeeded = true
        }
      }
    }
  }

  return {
    ok: true,
    archivePath,
    targetDir,
    manifest,
    extractedFiles,
    overwrittenFiles,
    skippedFiles,
    conflicts,
    stateRestored,
    initialVariablesSeeded,
    hint: POST_UNPACK_HUB_HINT,
  }
}
