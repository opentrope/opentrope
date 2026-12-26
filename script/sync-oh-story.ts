#!/usr/bin/env bun
/**
 * OpenTrope — Upstream `oh-story` (formerly `oh-story-claudecode`) Sync & Overlay Conflict Detector
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Syncs verbatim MIT methodology templates from `zenstory-ai/oh-story`
 * into `packages/story-core/templates/oh-story/upstream/` without ever mutating
 * upstream files in place, compares SHA-256 digests against `upstream/manifest.json`,
 * and flags conflicts whenever an added/modified/removed upstream file is targeted
 * by an OpenTrope overlay patch in `packages/story-core/templates/oh-story/overlay/`.
 *
 * Usage:
 *   bun run script/sync-oh-story.ts --source <local-dir-or-git-url> [--dry-run] [--json] [--ref <git-ref>] [--target <dir>] [--fail-on-conflict]
 */

import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"

export const UPSTREAM_REPO_URL = "https://github.com/zenstory-ai/oh-story"
export const UPSTREAM_GIT_URL = `${UPSTREAM_REPO_URL}.git`

export const UPSTREAM_SKILL_DIRS = [
  "story",
  "story-cover",
  "story-deslop",
  "story-import",
  "story-long-analyze",
  "story-long-scan",
  "story-long-write",
  "story-publish",
  "story-review",
  "story-setup",
  "story-short-analyze",
  "story-short-scan",
  "story-short-write",
] as const

export const IGNORED_BASENAMES = new Set([
  "__pycache__",
  ".DS_Store",
  "node_modules",
  ".git",
  "Thumbs.db",
  "dashboard-server.mjs",
])
export const IGNORED_EXTENSIONS = new Set([".pyc", ".pyo"])
export const IGNORED_RELATIVE_PATHS = new Set([
  "story/scripts/dashboard-server.mjs",
  "story/references/dashboard-and-update.md",
  // CDP-only scrapers & commands retired in favor of OpenTrope's built-in browser plugin (tools.browser.*).
  // story-long-scan/scripts/cdp-utils.js is retained because qidian-rank-scraper.js (--mode mobile),
  // qimao-rank-scraper.js (--source library), and long_scan_utils.js import its shared CLI helpers at load time.
  "story-long-scan/scripts/fanqie-rank-scraper.js",
  "story-long-scan/scripts/jjwxc-rank-scraper.js",
  "story-long-scan/scripts/ciweimao-rank-scraper.js",
  "story-short-scan/scripts/cdp-utils.js",
  "story-short-scan/scripts/dz-browse-scraper.js",
  "story-short-scan/scripts/heiyan-booklist-scraper.js",
  "story-setup/references/zcode/commands/browser-cdp.md",
])
export const IGNORED_RELATIVE_PREFIXES = ["story/assets/"] as const

export interface UpstreamFileEntry {
  sha256: string
  bytes: number
}

export interface UpstreamManifest {
  schemaVersion: 1
  upstream: {
    name: "oh-story" | "oh-story-claudecode"
    formerName?: "oh-story-claudecode"
    repo: string
    license: "MIT"
    version: string
    commit: string | null
  }
  skillDirs: string[]
  ignoredPatterns: string[]
  fileCount: number
  files: Record<string, UpstreamFileEntry>
}

export interface OverlayPatchDescriptor {
  id: string
  overlayFile: string
  targets: string[]
  strategy: "append" | "prepend" | "compose" | "reference-addon"
  description?: string
}

export interface OverlayManifest {
  schemaVersion: 1
  description?: string
  patches: OverlayPatchDescriptor[]
}

export interface OverlayConflict {
  upstreamPath: string
  changeType: "modified" | "removed"
  overlayId: string
  overlayFile: string
  strategy: string
  reason: string
}

export interface SyncDiffReport {
  sourceKind: "local" | "git"
  upstreamVersion: string
  previousVersion: string | null
  upstreamCommit: string | null
  previousCommit: string | null
  dryRun: boolean
  applied: boolean
  totalSourceFiles: number
  added: string[]
  modified: string[]
  removed: string[]
  unchangedCount: number
  conflicts: OverlayConflict[]
}

export interface SyncOptions {
  source: string
  targetRoot: string
  dryRun: boolean
  json: boolean
  ref?: string
  failOnConflict: boolean
}

const DEFAULT_TARGET_ROOT = path.resolve(import.meta.dir, "../packages/story-core/templates/oh-story")

const MIT_LICENSE_TEXT = `MIT License

Copyright (c) zenstory-ai / oh-story-claudecode Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

export function isGitUrl(source: string): boolean {
  return /^(?:https?:\/\/|ssh:\/\/|git@|file:\/\/)/.test(source) || source.endsWith(".git")
}

export function sha256Buffer(buf: Uint8Array): string {
  return crypto.createHash("sha256").update(buf).digest("hex")
}

function shouldIgnoreEntry(name: string, relPosixPath?: string, isDirectory = false): boolean {
  if (IGNORED_BASENAMES.has(name)) return true
  if (relPosixPath) {
    if (IGNORED_RELATIVE_PATHS.has(relPosixPath)) return true
    const probe = isDirectory ? `${relPosixPath}/` : relPosixPath
    if (IGNORED_RELATIVE_PREFIXES.some((prefix) => probe.startsWith(prefix))) return true
  }
  const ext = path.extname(name).toLowerCase()
  return IGNORED_EXTENSIONS.has(ext)
}

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join("/")
}

export function resolveSkillsRoot(baseDir: string): {
  skillsRoot: string
  repoRoot: string | null
  commit: string | null
  licensePath: string | null
} {
  const resolved = path.resolve(baseDir)
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Upstream source directory does not exist: ${resolved}`)
  }

  let skillsRoot = resolved
  let repoRoot: string | null = null

  // Full git repository layout: <repo>/skills/story/VERSION
  if (
    fs.existsSync(path.join(resolved, "skills", "story", "SKILL.md")) ||
    fs.existsSync(path.join(resolved, "skills", "story-long-write", "SKILL.md"))
  ) {
    skillsRoot = path.join(resolved, "skills")
    repoRoot = resolved
  } else if (
    fs.existsSync(path.join(resolved, "story", "SKILL.md")) ||
    fs.existsSync(path.join(resolved, "story-long-write", "SKILL.md"))
  ) {
    skillsRoot = resolved
    if (fs.existsSync(path.join(resolved, ".git"))) {
      repoRoot = resolved
    } else if (fs.existsSync(path.join(path.dirname(resolved), ".git"))) {
      repoRoot = path.dirname(resolved)
    }
  } else {
    throw new Error(
      `Could not locate oh-story skills under '${resolved}' (expected story/SKILL.md or skills/story/SKILL.md)`,
    )
  }

  let commit: string | null = null
  if (repoRoot) {
    const rev = spawnSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf-8" })
    if (rev.status === 0 && rev.stdout.trim()) {
      commit = rev.stdout.trim()
    }
  }

  let licensePath: string | null = null
  for (const candidate of [
    repoRoot ? path.join(repoRoot, "LICENSE") : null,
    repoRoot ? path.join(repoRoot, "LICENSE.MIT") : null,
    path.join(skillsRoot, "LICENSE"),
    path.join(skillsRoot, "LICENSE.MIT"),
  ]) {
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      licensePath = candidate
      break
    }
  }

  return { skillsRoot, repoRoot, commit, licensePath }
}

export function scanUpstreamSkillFiles(skillsRoot: string): {
  files: Record<string, UpstreamFileEntry>
  skillDirs: string[]
  version: string
} {
  const files: Record<string, UpstreamFileEntry> = {}
  const presentSkillDirs: string[] = []

  const walk = (absDir: string, relPrefix: string): void => {
    const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const relChild = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      const posixChild = toPosix(relChild)
      if (shouldIgnoreEntry(entry.name, posixChild, entry.isDirectory())) continue
      const absChild = path.join(absDir, entry.name)
      if (entry.isDirectory()) {
        walk(absChild, relChild)
      } else if (entry.isFile()) {
        const buf = fs.readFileSync(absChild)
        files[posixChild] = {
          sha256: sha256Buffer(buf),
          bytes: buf.byteLength,
        }
      }
    }
  }

  for (const skillDir of UPSTREAM_SKILL_DIRS) {
    const fullSkillDir = path.join(skillsRoot, skillDir)
    if (fs.existsSync(fullSkillDir) && fs.statSync(fullSkillDir).isDirectory()) {
      presentSkillDirs.push(skillDir)
      walk(fullSkillDir, skillDir)
    }
  }

  const versionFile = path.join(skillsRoot, "story", "VERSION")
  const version = fs.existsSync(versionFile) ? fs.readFileSync(versionFile, "utf-8").trim() : "unknown"

  return { files, skillDirs: presentSkillDirs, version }
}

export function readExistingManifest(upstreamRoot: string): UpstreamManifest | null {
  const manifestPath = path.join(upstreamRoot, "manifest.json")
  if (!fs.existsSync(manifestPath)) return null
  const raw = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as UpstreamManifest
  return raw
}

export function readOverlayManifest(overlayRoot: string): OverlayManifest | null {
  const manifestPath = path.join(overlayRoot, "overlay-manifest.json")
  if (!fs.existsSync(manifestPath)) return null
  return JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as OverlayManifest
}

function targetMatchesPath(targetPattern: string, upstreamRelPath: string): boolean {
  const normalizedPattern = toPosix(targetPattern).replace(/^\/+/, "")
  const normalizedPath = toPosix(upstreamRelPath).replace(/^\/+/, "")
  if (normalizedPattern === normalizedPath) return true
  if (normalizedPattern.endsWith("/*")) {
    const prefix = normalizedPattern.slice(0, -1)
    return normalizedPath.startsWith(prefix) && !normalizedPath.slice(prefix.length).includes("/")
  }
  if (normalizedPattern.endsWith("/**")) {
    const prefix = normalizedPattern.slice(0, -2)
    return normalizedPath.startsWith(prefix)
  }
  return false
}

export function detectOverlayConflicts(
  modified: string[],
  removed: string[],
  overlayManifest: OverlayManifest | null,
): OverlayConflict[] {
  if (!overlayManifest || !Array.isArray(overlayManifest.patches)) return []
  const conflicts: OverlayConflict[] = []

  const checkChange = (upstreamPath: string, changeType: "modified" | "removed"): void => {
    for (const patch of overlayManifest.patches) {
      for (const target of patch.targets) {
        if (targetMatchesPath(target, upstreamPath)) {
          conflicts.push({
            upstreamPath,
            changeType,
            overlayId: patch.id,
            overlayFile: patch.overlayFile,
            strategy: patch.strategy,
            reason:
              changeType === "removed"
                ? `Upstream file '${upstreamPath}' was removed, but overlay '${patch.overlayFile}' targets it.`
                : `Upstream file '${upstreamPath}' changed; verify compatibility with overlay '${patch.overlayFile}' (${patch.strategy}).`,
          })
          break
        }
      }
    }
  }

  for (const p of modified) checkChange(p, "modified")
  for (const p of removed) checkChange(p, "removed")

  return conflicts.sort(
    (a, b) => a.upstreamPath.localeCompare(b.upstreamPath) || a.overlayFile.localeCompare(b.overlayFile),
  )
}

function cloneGitSource(gitUrl: string, ref?: string): string {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-oh-story-sync-"))
  const cloneArgs = ["clone", "--depth", "1"]
  if (ref) {
    cloneArgs.push("--branch", ref)
  }
  cloneArgs.push(gitUrl, tempDir)
  const result = spawnSync("git", cloneArgs, { encoding: "utf-8" })
  if (result.status !== 0) {
    fs.rmSync(tempDir, { recursive: true, force: true })
    throw new Error(`git clone failed for '${gitUrl}': ${(result.stderr || result.stdout || "").trim()}`)
  }
  return tempDir
}

function applyUpstreamFiles(
  skillsRoot: string,
  upstreamRoot: string,
  scanned: { files: Record<string, UpstreamFileEntry>; skillDirs: string[]; version: string },
  commit: string | null,
  licensePath: string | null,
): void {
  fs.mkdirSync(upstreamRoot, { recursive: true })

  // Remove stale upstream skill dirs (including any retired dirs removed from UPSTREAM_SKILL_DIRS)
  for (const entry of fs.readdirSync(upstreamRoot, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      fs.rmSync(path.join(upstreamRoot, entry.name), { recursive: true, force: true })
    }
  }

  // Copy every tracked upstream file verbatim (exact byte-for-byte copy)
  for (const relPath of Object.keys(scanned.files).sort()) {
    const srcFile = path.join(skillsRoot, relPath)
    const destFile = path.join(upstreamRoot, relPath)
    fs.mkdirSync(path.dirname(destFile), { recursive: true })
    fs.copyFileSync(srcFile, destFile)
  }

  // Ensure MIT license exists cleanly inside upstream/
  const destLicense = path.join(upstreamRoot, "LICENSE.MIT")
  if (licensePath && fs.existsSync(licensePath)) {
    fs.copyFileSync(licensePath, destLicense)
  } else if (!fs.existsSync(destLicense)) {
    fs.writeFileSync(destLicense, MIT_LICENSE_TEXT, "utf-8")
  }

  const sortedFiles: Record<string, UpstreamFileEntry> = {}
  for (const key of Object.keys(scanned.files).sort()) {
    sortedFiles[key] = scanned.files[key]!
  }

  const manifest: UpstreamManifest = {
    schemaVersion: 1,
    upstream: {
      name: "oh-story",
      formerName: "oh-story-claudecode",
      repo: UPSTREAM_REPO_URL,
      license: "MIT",
      version: scanned.version,
      commit,
    },
    skillDirs: [...scanned.skillDirs].sort(),
    ignoredPatterns: [
      "__pycache__",
      "*.pyc",
      "*.pyo",
      ".DS_Store",
      "node_modules",
      ".git",
      "Thumbs.db",
      "dashboard-server.mjs",
      "browser-cdp/**",
      "story/assets/**",
      ...Array.from(IGNORED_RELATIVE_PATHS)
        .filter((p) => p !== "story/scripts/dashboard-server.mjs")
        .sort(),
    ],
    fileCount: Object.keys(sortedFiles).length,
    files: sortedFiles,
  }

  fs.writeFileSync(path.join(upstreamRoot, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf-8")
}

export function syncOhStory(options: SyncOptions): SyncDiffReport {
  const upstreamRoot = path.join(options.targetRoot, "upstream")
  const overlayRoot = path.join(options.targetRoot, "overlay")
  const sourceIsGit = isGitUrl(options.source)
  let tempCloneDir: string | null = null

  try {
    const localBase = sourceIsGit ? (tempCloneDir = cloneGitSource(options.source, options.ref)) : options.source
    const { skillsRoot, commit, licensePath } = resolveSkillsRoot(localBase)
    const scanned = scanUpstreamSkillFiles(skillsRoot)

    const existingManifest = readExistingManifest(upstreamRoot)
    const prevFiles = existingManifest?.files ?? {}
    const nextFiles = scanned.files

    const added: string[] = []
    const modified: string[] = []
    const removed: string[] = []
    let unchangedCount = 0

    for (const [relPath, nextMeta] of Object.entries(nextFiles)) {
      const prevMeta = prevFiles[relPath]
      if (!prevMeta) {
        added.push(relPath)
      } else if (prevMeta.sha256 !== nextMeta.sha256) {
        modified.push(relPath)
      } else {
        unchangedCount += 1
      }
    }

    for (const relPath of Object.keys(prevFiles)) {
      if (!Object.prototype.hasOwnProperty.call(nextFiles, relPath)) {
        removed.push(relPath)
      }
    }

    added.sort()
    modified.sort()
    removed.sort()

    const overlayManifest = readOverlayManifest(overlayRoot)
    const conflicts = detectOverlayConflicts(modified, removed, overlayManifest)

    let applied = false
    if (!options.dryRun) {
      applyUpstreamFiles(skillsRoot, upstreamRoot, scanned, commit, licensePath)
      applied = true
    }

    return {
      sourceKind: sourceIsGit ? "git" : "local",
      upstreamVersion: scanned.version,
      previousVersion: existingManifest?.upstream.version ?? null,
      upstreamCommit: commit,
      previousCommit: existingManifest?.upstream.commit ?? null,
      dryRun: options.dryRun,
      applied,
      totalSourceFiles: Object.keys(nextFiles).length,
      added,
      modified,
      removed,
      unchangedCount,
      conflicts,
    }
  } finally {
    if (tempCloneDir && fs.existsSync(tempCloneDir)) {
      fs.rmSync(tempCloneDir, { recursive: true, force: true })
    }
  }
}

export function formatSyncReport(report: SyncDiffReport): string {
  const lines: string[] = []
  lines.push(`OpenTrope oh-story Upstream Sync (${report.dryRun ? "DRY RUN" : "APPLIED"})`)
  lines.push(`  Upstream version : ${report.previousVersion ?? "(none)"} -> ${report.upstreamVersion}`)
  if (report.upstreamCommit || report.previousCommit) {
    lines.push(`  Upstream commit  : ${report.previousCommit ?? "(none)"} -> ${report.upstreamCommit ?? "(local)"}`)
  }
  lines.push(`  Source files     : ${report.totalSourceFiles}`)
  lines.push(
    `  Changes          : +${report.added.length} added, ~${report.modified.length} modified, -${report.removed.length} removed (${report.unchangedCount} unchanged)`,
  )

  const listPreview = (label: string, items: string[]): void => {
    if (items.length === 0) return
    lines.push(`  ${label}:`)
    for (const item of items.slice(0, 25)) {
      lines.push(`    - ${item}`)
    }
    if (items.length > 25) {
      lines.push(`    ... and ${items.length - 25} more`)
    }
  }

  listPreview("Added", report.added)
  listPreview("Modified", report.modified)
  listPreview("Removed", report.removed)

  if (report.conflicts.length > 0) {
    lines.push(`  OVERLAY CONFLICTS (${report.conflicts.length}):`)
    for (const conflict of report.conflicts) {
      lines.push(
        `    ! [${conflict.changeType}] ${conflict.upstreamPath} <-> overlay/${conflict.overlayFile} (${conflict.strategy})`,
      )
      lines.push(`      ${conflict.reason}`)
    }
  } else {
    lines.push("  Overlay conflicts: 0 (clean)")
  }

  return `${lines.join("\n")}\n`
}

export function parseCliArgs(argv: string[]): SyncOptions | { help: true } {
  let source = process.env.OH_STORY_SOURCE ?? UPSTREAM_GIT_URL
  let targetRoot = DEFAULT_TARGET_ROOT
  let dryRun = false
  let json = false
  let ref: string | undefined
  let failOnConflict = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === "-h" || arg === "--help") {
      return { help: true }
    } else if (arg === "--dry-run") {
      dryRun = true
    } else if (arg === "--json") {
      json = true
    } else if (arg === "--fail-on-conflict") {
      failOnConflict = true
    } else if (arg === "--source") {
      const value = argv[i + 1]
      if (!value) throw new Error("--source requires a local directory or git URL")
      source = value
      i += 1
    } else if (arg.startsWith("--source=")) {
      source = arg.slice("--source=".length)
    } else if (arg === "--target") {
      const value = argv[i + 1]
      if (!value) throw new Error("--target requires a directory path")
      targetRoot = path.resolve(value)
      i += 1
    } else if (arg.startsWith("--target=")) {
      targetRoot = path.resolve(arg.slice("--target=".length))
    } else if (arg === "--ref") {
      const value = argv[i + 1]
      if (!value) throw new Error("--ref requires a git branch, tag, or commit")
      ref = value
      i += 1
    } else if (arg.startsWith("--ref=")) {
      ref = arg.slice("--ref=".length)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  return { source, targetRoot, dryRun, json, ref, failOnConflict }
}

const USAGE = `Usage: bun run script/sync-oh-story.ts [options]

Options:
  --source <path|git-url>   Local oh-story skills dir, repo checkout, or git URL
                            (default: ${UPSTREAM_GIT_URL})
  --ref <branch|tag>        Git branch/tag when --source is a git URL
  --target <dir>            Target oh-story template root
                            (default: packages/story-core/templates/oh-story)
  --dry-run                 Compare SHA-256 hashes & check overlay conflicts without writing
  --json                    Emit structured JSON diff report
  --fail-on-conflict        Exit with code 1 if any overlay conflict is detected
  -h, --help                Show this help message
`

if (import.meta.main) {
  try {
    const parsed = parseCliArgs(process.argv.slice(2))
    if ("help" in parsed) {
      process.stdout.write(USAGE)
      process.exit(0)
    }
    const report = syncOhStory(parsed)
    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    } else {
      process.stdout.write(formatSyncReport(report))
    }
    if (parsed.failOnConflict && report.conflicts.length > 0) {
      process.exitCode = 1
    }
  } catch (err) {
    process.stderr.write(`sync-oh-story error: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 2
  }
}
