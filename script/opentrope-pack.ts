#!/usr/bin/env bun

import { createHash } from "node:crypto"
import { chmod, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"

export const REPO_ROOT = path.resolve(import.meta.dir, "..")
export const DEFAULT_STAGING_DIR = path.join(REPO_ROOT, "dist", "npm")
export const REQUIRED_LICENSE = "AGPL-3.0-only"
export const HOMEPAGE_URL = "https://opentrope.com"
export const REPOSITORY_URL = "git+https://github.com/opentrope/opentrope.git"
export const BUGS_URL = "https://github.com/opentrope/opentrope/issues"
export const STUB_BINARY_MARKER = "OPENTROPE_UNCOMPILED_BINARY_STUB"

export interface PlatformTarget {
  readonly id: string
  readonly os: "darwin" | "linux" | "win32"
  readonly cpu: "arm64" | "x64"
  readonly binaryName: "opentrope" | "opentrope.exe"
  readonly opencodeBinaryName: "opencode" | "opencode.exe"
  readonly buildDir: string
}

export const PLATFORM_TARGETS: readonly PlatformTarget[] = [
  {
    id: "darwin-arm64",
    os: "darwin",
    cpu: "arm64",
    binaryName: "opentrope",
    opencodeBinaryName: "opencode",
    buildDir: "cli-darwin-arm64",
  },
  {
    id: "darwin-x64",
    os: "darwin",
    cpu: "x64",
    binaryName: "opentrope",
    opencodeBinaryName: "opencode",
    buildDir: "cli-darwin-x64",
  },
  {
    id: "linux-x64",
    os: "linux",
    cpu: "x64",
    binaryName: "opentrope",
    opencodeBinaryName: "opencode",
    buildDir: "cli-linux-x64",
  },
  {
    id: "linux-arm64",
    os: "linux",
    cpu: "arm64",
    binaryName: "opentrope",
    opencodeBinaryName: "opencode",
    buildDir: "cli-linux-arm64",
  },
  {
    id: "windows-x64",
    os: "win32",
    cpu: "x64",
    binaryName: "opentrope.exe",
    opencodeBinaryName: "opencode.exe",
    buildDir: "cli-windows-x64",
  },
] as const

export const LIBRARY_PACKAGES = ["tavern-compat", "story-state", "story-core", "tui-story"] as const
export type LibraryPackageId = (typeof LIBRARY_PACKAGES)[number]

export const REQUIRED_OH_STORY_SKILLS = [
  "story",
  "story-long-write",
  "story-short-write",
  "story-long-analyze",
  "story-short-analyze",
  "story-long-scan",
  "story-short-scan",
  "story-import",
  "story-review",
  "story-deslop",
  "story-cover",
  "story-publish",
  "story-setup",
] as const

export const REQUIRED_OH_STORY_SUBAGENTS = [
  "story-architect",
  "narrative-writer",
  "character-designer",
  "consistency-checker",
  "chapter-extractor",
  "story-explorer",
  "story-researcher",
] as const

function requiredStoryCoreTemplatePaths(): string[] {
  const required = [
    "templates/oh-story/LICENSE.MIT",
    "templates/oh-story/upstream/manifest.json",
    "templates/oh-story/overlay/overlay-manifest.json",
    "templates/oh-story/upstream/story-long-write/references/genre-styles/通用长篇.md",
    "templates/oh-story/upstream/story-short-write/references/genre-styles/通用短篇.md",
  ]
  for (const skill of REQUIRED_OH_STORY_SKILLS) {
    required.push(`templates/oh-story/upstream/${skill}/SKILL.md`)
    required.push(`templates/oh-story/overlay/skills/${skill}.md`)
  }
  for (const agent of REQUIRED_OH_STORY_SUBAGENTS) {
    required.push(`templates/oh-story/upstream/story-setup/references/templates/agents/${agent}.md`)
    required.push(`templates/oh-story/overlay/agents/${agent}.md`)
  }
  return required
}

async function validateStagedStoryCoreTemplates(stageDir: string, pkgName: string): Promise<void> {
  const missing: string[] = []
  for (const relPath of requiredStoryCoreTemplatePaths()) {
    if (!(await fileExists(path.join(stageDir, relPath)))) {
      missing.push(relPath)
    }
  }
  if (missing.length > 0) {
    throw new Error(`${pkgName}: staged templates/oh-story/ is missing required files: ${missing.join(", ")}`)
  }

  const upstreamRoot = path.join(stageDir, "templates", "oh-story", "upstream")
  const skillEntries = await readdir(upstreamRoot, { withFileTypes: true })
  let discoveredSkillCount = 0
  for (const entry of skillEntries) {
    if (!entry.isDirectory()) continue
    if (await fileExists(path.join(upstreamRoot, entry.name, "SKILL.md"))) {
      discoveredSkillCount++
    }
  }
  if (discoveredSkillCount !== REQUIRED_OH_STORY_SKILLS.length) {
    throw new Error(
      `${pkgName}: expected ${REQUIRED_OH_STORY_SKILLS.length} staged SKILL.md files under templates/oh-story/upstream/, found ${discoveredSkillCount}`,
    )
  }

  const longGenreFiles = (
    await readdir(path.join(upstreamRoot, "story-long-write", "references", "genre-styles"))
  ).filter((name) => name.endsWith(".md"))
  const shortGenreFiles = (
    await readdir(path.join(upstreamRoot, "story-short-write", "references", "genre-styles"))
  ).filter((name) => name.endsWith(".md"))
  if (longGenreFiles.length < 38 || shortGenreFiles.length < 24) {
    throw new Error(
      `${pkgName}: expected >=38 long and >=24 short genre packs in staged templates/oh-story/upstream/, found ${longGenreFiles.length} long + ${shortGenreFiles.length} short`,
    )
  }
  if (
    (await fileExists(path.join(upstreamRoot, "story", "scripts", "dashboard-server.mjs"))) ||
    (await fileExists(path.join(upstreamRoot, "story", "assets"))) ||
    (await fileExists(path.join(upstreamRoot, "browser-cdp")))
  ) {
    throw new Error(`${pkgName}: staged templates/oh-story/upstream/ must not include excluded dashboard or retired CDP files`)
  }
}

function validatePackedStoryCoreTemplates(packedFiles: readonly string[], pkgName: string): void {
  const fileSet = new Set(packedFiles)
  const missing = requiredStoryCoreTemplatePaths().filter((relPath) => !fileSet.has(relPath))
  if (missing.length > 0) {
    throw new Error(`${pkgName}: npm pack output is missing required templates/oh-story/ files: ${missing.join(", ")}`)
  }
  const packedSkillFiles = packedFiles.filter((file) => /^templates\/oh-story\/upstream\/[^/]+\/SKILL\.md$/.test(file))
  if (packedSkillFiles.length !== REQUIRED_OH_STORY_SKILLS.length) {
    throw new Error(
      `${pkgName}: expected ${REQUIRED_OH_STORY_SKILLS.length} packed SKILL.md files under templates/oh-story/upstream/, found ${packedSkillFiles.length}`,
    )
  }
  const packedLongGenres = packedFiles.filter((file) =>
    /^templates\/oh-story\/upstream\/story-long-write\/references\/genre-styles\/[^/]+\.md$/.test(file),
  )
  const packedShortGenres = packedFiles.filter((file) =>
    /^templates\/oh-story\/upstream\/story-short-write\/references\/genre-styles\/[^/]+\.md$/.test(file),
  )
  if (packedLongGenres.length < 38 || packedShortGenres.length < 24) {
    throw new Error(
      `${pkgName}: expected >=38 long and >=24 short packed genre packs, found ${packedLongGenres.length} long + ${packedShortGenres.length} short`,
    )
  }
  const forbiddenPacked = packedFiles.filter(
    (file) =>
      file.endsWith("dashboard-server.mjs") ||
      file.startsWith("templates/oh-story/upstream/story/assets/") ||
      file === "templates/oh-story/upstream/story/references/dashboard-and-update.md" ||
      file.startsWith("templates/oh-story/upstream/browser-cdp/"),
  )
  if (forbiddenPacked.length > 0) {
    throw new Error(
      `${pkgName}: npm pack output includes excluded dashboard or retired CDP files: ${forbiddenPacked.join(", ")}`,
    )
  }
}

export type StagedPackageKind = "library" | "platform-binary" | "root-cli"
export type BinaryKind = "compiled" | "stub" | "n/a"

export interface NpmPackDryRunResult {
  name: string
  version: string
  filename: string
  size: number
  unpackedSize: number
  entryCount: number
  files: string[]
}

export interface StagedPackageRecord {
  name: string
  version: string
  kind: StagedPackageKind
  dir: string
  relativeDir: string
  binaryKind: BinaryKind
  binaryPath?: string
  binarySha256?: string
  os?: string[]
  cpu?: string[]
  publishOrder: number
  dryRunPack?: NpmPackDryRunResult
}

export interface PackManifest {
  version: string
  license: string
  stagedAt: string
  stagingDir: string
  packages: StagedPackageRecord[]
}

export interface PackOptions {
  version?: string
  outDir?: string
  dryRun?: boolean
  packTarballs?: boolean
  compileCurrent?: boolean
  binariesDir?: string
  json?: boolean
}

interface RootPackageJson {
  version: string
  workspaces?: {
    catalog?: Record<string, string>
  }
}

interface PackageManifestJson {
  name: string
  version: string
  description?: string
  type?: string
  license?: string
  homepage?: string
  repository?: { type: string; url: string; directory?: string } | string
  bugs?: { url: string } | string
  keywords?: string[]
  main?: string
  module?: string
  types?: string
  bin?: string | Record<string, string>
  files?: string[]
  exports?: Record<string, unknown>
  os?: string[]
  cpu?: string[]
  engines?: Record<string, string>
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  publishConfig?: { access?: string; [key: string]: unknown }
}

export function detectHostTargetId(): string | null {
  const osPart = process.platform === "win32" ? "windows" : process.platform
  const id = `${osPart}-${process.arch}`
  return PLATFORM_TARGETS.some((t) => t.id === id) ? id : null
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath)
    return true
  } catch {
    return false
  }
}

export async function isNativeBinary(filePath: string, expectedOs: "darwin" | "linux" | "win32"): Promise<boolean> {
  const raw = await readFile(filePath)
  if (raw.length < 4) return false
  if (raw.includes(Buffer.from(STUB_BINARY_MARKER, "utf8"))) return false

  if (expectedOs === "darwin") {
    // Mach-O 32/64 (MH_MAGIC/MH_CIGAM/MH_MAGIC_64/MH_CIGAM_64) or Fat/Universal binary
    const magic = raw.readUInt32BE(0)
    return (
      magic === 0xfeedface ||
      magic === 0xcefaedfe ||
      magic === 0xfeedfacf ||
      magic === 0xcffaedfe ||
      magic === 0xcafebabe ||
      magic === 0xbebafeca
    )
  }
  if (expectedOs === "linux") {
    // ELF header: 0x7f 'E' 'L' 'F'
    return raw[0] === 0x7f && raw[1] === 0x45 && raw[2] === 0x4c && raw[3] === 0x46
  }
  if (expectedOs === "win32") {
    // PE/MZ header: 'M' 'Z'
    return raw[0] === 0x4d && raw[1] === 0x5a
  }
  return false
}

async function sha256File(filePath: string): Promise<string> {
  const bytes = await readFile(filePath)
  return createHash("sha256").update(bytes).digest("hex")
}

async function loadRootMetadata(): Promise<{
  defaultVersion: string
  catalog: Record<string, string>
  licenseText: string
  noticeText: string
}> {
  const rootPkg = (await Bun.file(path.join(REPO_ROOT, "package.json")).json()) as RootPackageJson
  const licenseText = await readFile(path.join(REPO_ROOT, "LICENSE"), "utf8")
  const noticeText = await readFile(path.join(REPO_ROOT, "NOTICE"), "utf8")

  if (!licenseText.includes("GNU AFFERO GENERAL PUBLIC LICENSE") || !licenseText.includes("Version 3")) {
    throw new Error("Root LICENSE file is not GNU AGPL v3")
  }

  return {
    defaultVersion: rootPkg.version,
    catalog: rootPkg.workspaces?.catalog ?? {},
    licenseText,
    noticeText,
  }
}

function resolveDependencyMap(
  deps: Record<string, string> | undefined,
  version: string,
  catalog: Record<string, string>,
  publishedWorkspacePackages: ReadonlySet<string>,
  ownerPkgName: string,
): Record<string, string> | undefined {
  if (!deps || Object.keys(deps).length === 0) return undefined

  const resolved: Record<string, string> = {}
  for (const [depName, spec] of Object.entries(deps)) {
    if (spec.startsWith("workspace:")) {
      if (!publishedWorkspacePackages.has(depName)) {
        throw new Error(
          `${ownerPkgName} has workspace dependency "${depName}": "${spec}", which is not in the published @opentrope/* matrix`,
        )
      }
      const suffix = spec.slice("workspace:".length)
      if (suffix === "*" || suffix === "") {
        resolved[depName] = version
      } else if (suffix === "^") {
        resolved[depName] = `^${version}`
      } else if (suffix === "~") {
        resolved[depName] = `~${version}`
      } else {
        resolved[depName] = suffix
      }
    } else if (spec === "catalog:") {
      const catalogVersion = catalog[depName]
      if (!catalogVersion) {
        throw new Error(
          `${ownerPkgName} references catalog dependency "${depName}", not found in root workspaces.catalog`,
        )
      }
      resolved[depName] = catalogVersion
    } else if (spec.startsWith("file:") || spec.startsWith("link:")) {
      throw new Error(`${ownerPkgName} has non-publishable dependency "${depName}": "${spec}"`)
    } else {
      resolved[depName] = spec
    }
  }
  return resolved
}

function shouldSkipCopiedEntry(srcPath: string): boolean {
  const base = path.basename(srcPath)
  if (
    base === "node_modules" ||
    base === ".DS_Store" ||
    base === ".git" ||
    base === "tsconfig.tsbuildinfo" ||
    base.endsWith(".test.ts") ||
    base.endsWith(".test.tsx") ||
    base.endsWith(".spec.ts") ||
    base.endsWith(".spec.tsx")
  ) {
    return true
  }
  return false
}

async function copyFilteredTree(srcDir: string, destDir: string): Promise<void> {
  await mkdir(destDir, { recursive: true })
  const entries = await readdir(srcDir, { withFileTypes: true })
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name)
    if (shouldSkipCopiedEntry(srcPath)) continue
    const destPath = path.join(destDir, entry.name)
    if (entry.isDirectory()) {
      await copyFilteredTree(srcPath, destPath)
    } else if (entry.isFile()) {
      await cp(srcPath, destPath)
    }
  }
}

function buildRootCliReadme(version: string): string {
  return `# OpenTrope (\`opentrope\` / \`otr\`)

Open-source AI writing & interactive roleplay agent with native SillyTavern CCv2/CCv3 card, World Info (Lorebook), Preset, and Regex compatibility.

- Website: ${HOMEPAGE_URL}
- Source: https://github.com/opentrope/opentrope
- License: ${REQUIRED_LICENSE}
- Version: \`${version}\`

## Installation

\`\`\`bash
npm install -g opentrope
\`\`\`

## Quick Start

\`\`\`bash
# Launch interactive TUI
opentrope
# Short alias
otr

# Initialize a novel workspace
opentrope init "My Story"

# Import SillyTavern assets
opentrope import-card ./character.png
opentrope import-preset ./preset.json
opentrope import-chat ./chat.jsonl
\`\`\`

## Modes

- **\`plan\`** — Outline, worldbuilding, character design, and structured story planning
- **\`write\`** — Stream-to-Disk prose drafting with isolated context and async logistics settlement
- **\`tavern\`** — Copy-on-Write branch roleplay, swipes, and one-click distillation back to outline or chapters

## Platform Binaries

Prebuilt native binaries are resolved automatically via \`optionalDependencies\`:

- \`@opentrope/cli-darwin-arm64\`
- \`@opentrope/cli-darwin-x64\`
- \`@opentrope/cli-linux-x64\`
- \`@opentrope/cli-linux-arm64\`
- \`@opentrope/cli-windows-x64\`

## License

GNU Affero General Public License v3.0 (\`${REQUIRED_LICENSE}\`). See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
`
}

function buildPlatformSubpackageReadme(target: PlatformTarget, version: string): string {
  return `# @opentrope/cli-${target.id}

Prebuilt native OpenTrope CLI binary for \`${target.id}\` (\`os: ${target.os}\`, \`cpu: ${target.cpu}\`).

- Version: \`${version}\`
- License: ${REQUIRED_LICENSE}
- Website: ${HOMEPAGE_URL}
- Repository: https://github.com/opentrope/opentrope

This package is normally installed automatically as an optional dependency of [\`opentrope\`](https://www.npmjs.com/package/opentrope).

\`\`\`bash
npm install -g opentrope
\`\`\`
`
}

function buildLibraryPackageReadme(pkgName: string, description: string, version: string): string {
  return `# ${pkgName}

${description}

- Version: \`${version}\`
- License: ${REQUIRED_LICENSE}
- Website: ${HOMEPAGE_URL}
- Repository: https://github.com/opentrope/opentrope

Part of the OpenTrope monorepo. Licensed under GNU Affero General Public License v3.0 (\`${REQUIRED_LICENSE}\`). See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
`
}

function buildStubBinaryContent(target: PlatformTarget, version: string): string {
  if (target.os === "win32") {
    return [
      "@echo off",
      `REM ${STUB_BINARY_MARKER} target=${target.id} version=${version}`,
      `echo OpenTrope native binary for ${target.id} was not compiled in this dry-run staging output. 1>&2`,
      "exit /b 1",
      "",
    ].join("\r\n")
  }
  return [
    "#!/usr/bin/env sh",
    `# ${STUB_BINARY_MARKER} target=${target.id} version=${version}`,
    `echo "OpenTrope native binary for ${target.id} was not compiled in this dry-run staging output." >&2`,
    "exit 1",
    "",
  ].join("\n")
}

async function findPrebuiltBinary(binariesDir: string, target: PlatformTarget): Promise<string | null> {
  const candidates = [
    path.join(binariesDir, target.id, "bin", target.binaryName),
    path.join(binariesDir, target.id, "bin", target.opencodeBinaryName),
    path.join(binariesDir, target.buildDir, "bin", target.binaryName),
    path.join(binariesDir, target.buildDir, "bin", target.opencodeBinaryName),
    path.join(binariesDir, target.id, target.binaryName),
    path.join(binariesDir, `@opentrope`, `cli-${target.id}`, "bin", target.binaryName),
  ]
  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate
  }
  return null
}

async function compileCurrentHostBinary(target: PlatformTarget, version: string, stagingDir: string): Promise<string> {
  const tmpOutDir = path.join(stagingDir, ".compile-tmp")
  await rm(tmpOutDir, { recursive: true, force: true })
  await mkdir(tmpOutDir, { recursive: true })

  const cliDir = path.join(REPO_ROOT, "packages", "cli")
  const proc = Bun.spawn(
    [
      process.execPath,
      "run",
      "script/build.ts",
      "--single",
      "--skip-install",
      "--skip-web-ui",
      "--skip-ripgrep",
      `--outdir=${tmpOutDir}`,
    ],
    {
      cwd: cliDir,
      env: {
        ...process.env,
        OPENCODE_VERSION: version,
        OPENCODE_CHANNEL: "alpha",
        OPENTROPE_VERSION: version,
      },
      stdout: "inherit",
      stderr: "inherit",
    },
  )
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    await rm(tmpOutDir, { recursive: true, force: true })
    throw new Error(`Failed to compile host CLI binary for ${target.id} (exit code ${exitCode})`)
  }

  const compiledPath = path.join(tmpOutDir, target.buildDir, "bin", target.opencodeBinaryName)
  if (!(await fileExists(compiledPath))) {
    await rm(tmpOutDir, { recursive: true, force: true })
    throw new Error(`Expected compiled binary not found at ${compiledPath}`)
  }
  return compiledPath
}

function collectExportTargets(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value)
    return
  }
  if (value && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      collectExportTargets(nested, out)
    }
  }
}

async function validateWildcardTarget(stageDir: string, target: string): Promise<void> {
  const normalized = target.replace(/^\.\//, "")
  const starIdx = normalized.indexOf("*")
  const prefixDir = path.dirname(normalized.slice(0, starIdx) + "x")
  const absPrefixDir = path.join(stageDir, prefixDir)
  if (!(await fileExists(absPrefixDir))) {
    throw new Error(`Wildcard export "${target}" points to missing directory "${prefixDir}"`)
  }
  const suffix = normalized.slice(starIdx + 1)
  const glob = new Bun.Glob(normalized)
  let count = 0
  for await (const match of glob.scan({ cwd: stageDir })) {
    if (match.endsWith(suffix)) {
      count++
      break
    }
  }
  if (count === 0) {
    throw new Error(`Wildcard export "${target}" matched zero files in ${stageDir}`)
  }
}

export async function validateStagedPackage(
  record: StagedPackageRecord,
  expectedVersion: string,
): Promise<{ checkedExports: number; checkedBins: number }> {
  const pkgJsonPath = path.join(record.dir, "package.json")
  const rawJson = await readFile(pkgJsonPath, "utf8")
  const pkg = JSON.parse(rawJson) as PackageManifestJson

  if (pkg.name !== record.name) {
    throw new Error(`${record.name}: manifest name mismatch (got "${pkg.name}")`)
  }
  if (pkg.version !== expectedVersion) {
    throw new Error(`${record.name}: manifest version mismatch (expected "${expectedVersion}", got "${pkg.version}")`)
  }
  if (pkg.license !== REQUIRED_LICENSE) {
    throw new Error(`${record.name}: license must be "${REQUIRED_LICENSE}", got "${pkg.license}"`)
  }
  if (pkg.homepage !== HOMEPAGE_URL) {
    throw new Error(`${record.name}: homepage must be "${HOMEPAGE_URL}", got "${pkg.homepage}"`)
  }
  if (pkg.publishConfig?.access !== "public") {
    throw new Error(`${record.name}: publishConfig.access must be "public"`)
  }

  // Zero workspace:/catalog:/file:/link: leaks anywhere in staged manifest
  for (const forbidden of ['"workspace:', '"catalog:', '"file:', '"link:']) {
    if (rawJson.includes(forbidden)) {
      throw new Error(`${record.name}: leaked non-publishable protocol (${forbidden}...) in staged package.json`)
    }
  }
  const depBlocks = [pkg.dependencies, pkg.optionalDependencies, pkg.peerDependencies, pkg.devDependencies]
  for (const block of depBlocks) {
    if (!block) continue
    for (const [dep, spec] of Object.entries(block)) {
      if (/^(workspace|catalog|file|link):/.test(spec)) {
        throw new Error(`${record.name}: leaked dependency protocol "${dep}": "${spec}"`)
      }
    }
  }

  // Verify LICENSE and README.md
  const licensePath = path.join(record.dir, "LICENSE")
  if (!(await fileExists(licensePath))) {
    throw new Error(`${record.name}: missing LICENSE file in staged directory`)
  }
  const licenseContent = await readFile(licensePath, "utf8")
  if (!licenseContent.includes("GNU AFFERO GENERAL PUBLIC LICENSE") || !licenseContent.includes("Version 3")) {
    throw new Error(`${record.name}: staged LICENSE file is not GNU AGPL v3`)
  }

  const readmePath = path.join(record.dir, "README.md")
  if (!(await fileExists(readmePath))) {
    throw new Error(`${record.name}: missing README.md in staged directory`)
  }
  const readmeContent = await readFile(readmePath, "utf8")
  if (readmeContent.trim().length < 20) {
    throw new Error(`${record.name}: staged README.md is unexpectedly empty`)
  }
  if (readmeContent.includes("opencode.ai") || readmeContent.includes("anomalyco/opencode")) {
    throw new Error(`${record.name}: staged README.md contains upstream OpenCode links`)
  }

  // Validate entrypoints (exports, main, module, types)
  let checkedExports = 0
  for (const field of ["main", "module", "types"] as const) {
    const val = pkg[field]
    if (!val) continue
    const abs = path.resolve(record.dir, val)
    if (!abs.startsWith(record.dir + path.sep) || !(await fileExists(abs))) {
      throw new Error(`${record.name}: missing "${field}" entrypoint "${val}"`)
    }
    checkedExports++
  }

  if (pkg.exports) {
    const targets: string[] = []
    collectExportTargets(pkg.exports, targets)
    for (const target of targets) {
      if (target.includes("*")) {
        await validateWildcardTarget(record.dir, target)
      } else {
        const abs = path.resolve(record.dir, target)
        if (!abs.startsWith(record.dir + path.sep) || !(await fileExists(abs))) {
          throw new Error(`${record.name}: missing export entrypoint "${target}"`)
        }
      }
      checkedExports++
    }
  }

  // Validate bin paths
  let checkedBins = 0
  if (pkg.bin) {
    const entries = typeof pkg.bin === "string" ? [[pkg.name, pkg.bin] as const] : Object.entries(pkg.bin)
    if (entries.length === 0) {
      throw new Error(`${record.name}: empty bin object`)
    }
    for (const [cmd, binRel] of entries) {
      if (!binRel || binRel.startsWith("/") || binRel.includes("..")) {
        throw new Error(`${record.name}: invalid bin path for "${cmd}": "${binRel}"`)
      }
      const absBin = path.resolve(record.dir, binRel)
      if (!absBin.startsWith(record.dir + path.sep) || !(await fileExists(absBin))) {
        throw new Error(`${record.name}: missing bin target "${binRel}" for command "${cmd}"`)
      }
      const info = await stat(absBin)
      if (info.size === 0) {
        throw new Error(`${record.name}: bin target "${binRel}" is empty`)
      }
      if (process.platform !== "win32" && (info.mode & 0o111) === 0) {
        throw new Error(`${record.name}: bin target "${binRel}" is not executable`)
      }
      checkedBins++
    }
  }

  // Package-kind specific assertions
  if (record.kind === "root-cli") {
    const binObj = typeof pkg.bin === "object" && pkg.bin ? pkg.bin : {}
    if (binObj.opentrope !== "bin/opentrope.cjs" || binObj.otr !== "bin/otr.cjs") {
      throw new Error(`${record.name}: expected bin { opentrope: "bin/opentrope.cjs", otr: "bin/otr.cjs" }`)
    }
    for (const target of PLATFORM_TARGETS) {
      const depName = `@opentrope/cli-${target.id}`
      if (pkg.optionalDependencies?.[depName] !== expectedVersion) {
        throw new Error(`${record.name}: optionalDependencies["${depName}"] must equal "${expectedVersion}"`)
      }
    }
  }

  if (record.kind === "platform-binary") {
    if (!Array.isArray(pkg.os) || pkg.os.length !== 1) {
      throw new Error(`${record.name}: platform package must declare exact single-entry os array`)
    }
    if (!Array.isArray(pkg.cpu) || pkg.cpu.length !== 1) {
      throw new Error(`${record.name}: platform package must declare exact single-entry cpu array`)
    }
    if (checkedBins < 1) {
      throw new Error(`${record.name}: platform package must declare bin metadata`)
    }
  }

  if (record.name === "@opentrope/story-core") {
    await validateStagedStoryCoreTemplates(record.dir, record.name)
  }

  return { checkedExports, checkedBins }
}

interface RawNpmPackEntry {
  name: string
  version: string
  filename: string
  size: number
  unpackedSize: number
  entryCount: number
  files: Array<{ path: string }>
}

function isRawNpmPackEntry(value: unknown): value is RawNpmPackEntry {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    typeof record.name === "string" &&
    typeof record.version === "string" &&
    typeof record.filename === "string" &&
    Array.isArray(record.files)
  )
}

function extractNpmPackJson(stdout: string, pkgName: string): unknown {
  const trimmed = stdout.trim()
  if (!trimmed) {
    throw new Error(`${pkgName}: empty output from npm pack --dry-run --json`)
  }
  try {
    return JSON.parse(trimmed)
  } catch {
    // Fallback if npm emitted notice lines before/after the JSON payload:
    // JSON output from `npm pack --json` always starts at the beginning of a line with `{` or `[`.
    let offset = 0
    for (const line of trimmed.split("\n")) {
      const firstChar = line.trimStart()[0]
      if (firstChar === "{" || firstChar === "[") {
        const endChar = firstChar === "{" ? "}" : "]"
        const start = trimmed.indexOf(firstChar, offset)
        const end = trimmed.lastIndexOf(endChar)
        if (start !== -1 && end > start) {
          try {
            return JSON.parse(trimmed.slice(start, end + 1))
          } catch {
            // Try next candidate line
          }
        }
      }
      offset += line.length + 1
    }
    throw new Error(`${pkgName}: unable to parse JSON output from npm pack --dry-run:\n${stdout}`)
  }
}

export function parseNpmPackJson(stdout: string, pkgName: string): NpmPackDryRunResult {
  const parsed = extractNpmPackJson(stdout, pkgName)
  // npm <=11 returns RawNpmPackEntry[]; npm >=12 returns { [pkgName]: RawNpmPackEntry }
  const entry = Array.isArray(parsed)
    ? parsed[0]
    : isRawNpmPackEntry(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? ((parsed as Record<string, unknown>)[pkgName] ?? Object.values(parsed as Record<string, unknown>)[0])
        : undefined

  if (!isRawNpmPackEntry(entry)) {
    throw new Error(`${pkgName}: unexpected npm pack --json payload:\n${stdout}`)
  }

  return {
    name: entry.name,
    version: entry.version,
    filename: entry.filename,
    size: entry.size,
    unpackedSize: entry.unpackedSize,
    entryCount: entry.entryCount,
    files: entry.files.map((f) => f.path),
  }
}

export async function runNpmPackDryRun(
  record: StagedPackageRecord,
  options?: { packDestination?: string; npmCacheDir?: string },
): Promise<NpmPackDryRunResult> {
  const args = options?.packDestination
    ? ["pack", "--json", "--pack-destination", options.packDestination]
    : ["pack", "--dry-run", "--json"]
  if (options?.npmCacheDir) {
    args.push("--cache", options.npmCacheDir)
  }

  const proc = Bun.spawn(["npm", ...args], {
    cwd: record.dir,
    env: {
      ...process.env,
      npm_config_loglevel: "error",
      npm_config_update_notifier: "false",
    },
    stdout: "pipe",
    stderr: "pipe",
  })

  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])

  if (exitCode !== 0) {
    throw new Error(`npm pack failed for ${record.name} (exit ${exitCode}):\n${stderr || stdout}`)
  }

  const result = parseNpmPackJson(stdout, record.name)
  const fileSet = new Set(result.files)

  // Verify critical files are actually packed into the tarball
  for (const required of ["package.json", "LICENSE", "README.md"]) {
    if (!fileSet.has(required)) {
      throw new Error(`${record.name}: npm pack output is missing required file "${required}"`)
    }
  }

  // Verify all declared bin paths and non-wildcard exports appear in tarball
  const pkg = (await Bun.file(path.join(record.dir, "package.json")).json()) as PackageManifestJson
  if (pkg.bin) {
    const binPaths = typeof pkg.bin === "string" ? [pkg.bin] : Object.values(pkg.bin)
    for (const binPath of binPaths) {
      const normalized = binPath.replace(/^\.\//, "")
      if (!fileSet.has(normalized)) {
        throw new Error(`${record.name}: npm pack output is missing bin file "${normalized}"`)
      }
    }
  }

  if (pkg.exports) {
    const targets: string[] = []
    collectExportTargets(pkg.exports, targets)
    for (const target of targets) {
      if (target.includes("*")) continue
      const normalized = target.replace(/^\.\//, "")
      if (!fileSet.has(normalized)) {
        throw new Error(`${record.name}: npm pack output is missing exported entrypoint "${normalized}"`)
      }
    }
  }

  if (record.name === "@opentrope/story-core") {
    validatePackedStoryCoreTemplates(result.files, record.name)
  }

  // Ensure zero test / env / node_modules leaks in packed file list
  for (const packedPath of result.files) {
    if (
      packedPath.includes("node_modules/") ||
      packedPath.endsWith(".test.ts") ||
      packedPath.endsWith(".test.tsx") ||
      packedPath.endsWith(".spec.ts") ||
      packedPath.endsWith(".env") ||
      packedPath.endsWith(".DS_Store")
    ) {
      throw new Error(`${record.name}: forbidden file leaked into npm tarball: "${packedPath}"`)
    }
  }

  return result
}

export async function stageAllPackages(options: PackOptions = {}): Promise<PackManifest> {
  const { defaultVersion, catalog, licenseText, noticeText } = await loadRootMetadata()
  const version = options.version ?? defaultVersion
  const stagingDir = path.resolve(options.outDir ?? DEFAULT_STAGING_DIR)
  const dryRun = options.dryRun ?? false
  const packTarballs = options.packTarballs ?? false
  const compileCurrent = options.compileCurrent ?? false
  const binariesDir = options.binariesDir ? path.resolve(options.binariesDir) : undefined

  const publishedWorkspacePackages = new Set<string>(LIBRARY_PACKAGES.map((id) => `@opentrope/${id}`))

  await rm(stagingDir, { recursive: true, force: true })
  await mkdir(stagingDir, { recursive: true })

  const records: StagedPackageRecord[] = []
  let publishOrder = 1

  // 1. Stage 4 @opentrope/* library packages in topological order
  for (const pkgId of LIBRARY_PACKAGES) {
    const srcRoot = path.join(REPO_ROOT, "packages", pkgId)
    const srcPkg = (await Bun.file(path.join(srcRoot, "package.json")).json()) as PackageManifestJson
    const stageDir = path.join(stagingDir, "@opentrope", pkgId)
    await mkdir(stageDir, { recursive: true })

    const filesList =
      srcPkg.files && srcPkg.files.length > 0 ? [...srcPkg.files] : ["src", "LICENSE", "NOTICE", "README.md"]
    for (const requiredFile of ["LICENSE", "NOTICE", "README.md"]) {
      if (!filesList.includes(requiredFile)) filesList.push(requiredFile)
    }

    for (const entry of filesList) {
      if (entry === "LICENSE" || entry === "NOTICE" || entry === "README.md") continue
      const srcPath = path.join(srcRoot, entry)
      if (!(await fileExists(srcPath))) {
        throw new Error(`@opentrope/${pkgId}: declared files entry "${entry}" does not exist in ${srcRoot}`)
      }
      const info = await stat(srcPath)
      const destPath = path.join(stageDir, entry)
      if (info.isDirectory()) {
        await copyFilteredTree(srcPath, destPath)
      } else {
        await mkdir(path.dirname(destPath), { recursive: true })
        await cp(srcPath, destPath)
      }
    }

    await writeFile(path.join(stageDir, "LICENSE"), licenseText, "utf8")
    await writeFile(path.join(stageDir, "NOTICE"), noticeText, "utf8")

    const srcReadmePath = path.join(srcRoot, "README.md")
    if (await fileExists(srcReadmePath)) {
      await cp(srcReadmePath, path.join(stageDir, "README.md"))
    } else {
      await writeFile(
        path.join(stageDir, "README.md"),
        buildLibraryPackageReadme(`@opentrope/${pkgId}`, srcPkg.description ?? `OpenTrope ${pkgId} package`, version),
        "utf8",
      )
    }

    const dependencies = resolveDependencyMap(
      srcPkg.dependencies,
      version,
      catalog,
      publishedWorkspacePackages,
      `@opentrope/${pkgId}`,
    )
    const optionalDependencies = resolveDependencyMap(
      srcPkg.optionalDependencies,
      version,
      catalog,
      publishedWorkspacePackages,
      `@opentrope/${pkgId}`,
    )
    const peerDependencies = resolveDependencyMap(
      srcPkg.peerDependencies,
      version,
      catalog,
      publishedWorkspacePackages,
      `@opentrope/${pkgId}`,
    )

    const stagedManifest: PackageManifestJson = {
      name: `@opentrope/${pkgId}`,
      version,
      description: srcPkg.description ?? `OpenTrope ${pkgId} package`,
      type: srcPkg.type ?? "module",
      license: REQUIRED_LICENSE,
      homepage: HOMEPAGE_URL,
      repository: {
        type: "git",
        url: REPOSITORY_URL,
        directory: `packages/${pkgId}`,
      },
      bugs: {
        url: BUGS_URL,
      },
      files: filesList,
      exports: srcPkg.exports ?? { ".": "./src/index.ts" },
      ...(dependencies ? { dependencies } : {}),
      ...(optionalDependencies ? { optionalDependencies } : {}),
      ...(peerDependencies ? { peerDependencies } : {}),
      publishConfig: {
        access: "public",
      },
    }

    await writeFile(path.join(stageDir, "package.json"), JSON.stringify(stagedManifest, null, 2) + "\n", "utf8")

    records.push({
      name: `@opentrope/${pkgId}`,
      version,
      kind: "library",
      dir: stageDir,
      relativeDir: path.relative(stagingDir, stageDir),
      binaryKind: "n/a",
      publishOrder: publishOrder++,
    })
  }

  // 2. Stage 5 @opentrope/cli-<os>-<arch> platform binary subpackages
  const hostTargetId = detectHostTargetId()
  let compiledHostBinaryPath: string | null = null
  if (compileCurrent) {
    const hostTarget = PLATFORM_TARGETS.find((t) => t.id === hostTargetId)
    if (!hostTarget) {
      throw new Error(`--compile-current is not supported on host platform ${process.platform}-${process.arch}`)
    }
    console.log(`Compiling native OpenTrope CLI binary for current host (${hostTarget.id})...`)
    compiledHostBinaryPath = await compileCurrentHostBinary(hostTarget, version, stagingDir)
  }

  try {
    for (const target of PLATFORM_TARGETS) {
      const pkgName = `@opentrope/cli-${target.id}`
      const stageDir = path.join(stagingDir, "@opentrope", `cli-${target.id}`)
      const binDir = path.join(stageDir, "bin")
      const binFilePath = path.join(binDir, target.binaryName)
      await mkdir(binDir, { recursive: true })

      let binaryKind: BinaryKind = "stub"
      const prebuilt = binariesDir ? await findPrebuiltBinary(binariesDir, target) : null

      if (prebuilt) {
        await cp(prebuilt, binFilePath)
        await chmod(binFilePath, 0o755)
        if (!(await isNativeBinary(binFilePath, target.os))) {
          throw new Error(`${pkgName}: prebuilt binary at ${prebuilt} is not a valid ${target.os} executable`)
        }
        binaryKind = "compiled"
      } else if (compiledHostBinaryPath && target.id === hostTargetId) {
        await cp(compiledHostBinaryPath, binFilePath)
        await chmod(binFilePath, 0o755)
        if (!(await isNativeBinary(binFilePath, target.os))) {
          throw new Error(`${pkgName}: compiled binary at ${binFilePath} failed native ${target.os} header check`)
        }
        binaryKind = "compiled"
      } else {
        await writeFile(binFilePath, buildStubBinaryContent(target, version), "utf8")
        await chmod(binFilePath, 0o755)
        binaryKind = "stub"
      }

      await writeFile(path.join(stageDir, "LICENSE"), licenseText, "utf8")
      await writeFile(path.join(stageDir, "NOTICE"), noticeText, "utf8")
      await writeFile(path.join(stageDir, "README.md"), buildPlatformSubpackageReadme(target, version), "utf8")

      const platformManifest: PackageManifestJson = {
        name: pkgName,
        version,
        description: `Prebuilt OpenTrope CLI native binary for ${target.id}`,
        license: REQUIRED_LICENSE,
        homepage: HOMEPAGE_URL,
        repository: {
          type: "git",
          url: REPOSITORY_URL,
          directory: "packages/cli",
        },
        bugs: {
          url: BUGS_URL,
        },
        os: [target.os],
        cpu: [target.cpu],
        bin: {
          [`opentrope-${target.id}`]: `bin/${target.binaryName}`,
        },
        files: ["bin", "LICENSE", "NOTICE", "README.md"],
        publishConfig: {
          access: "public",
        },
      }

      await writeFile(path.join(stageDir, "package.json"), JSON.stringify(platformManifest, null, 2) + "\n", "utf8")

      records.push({
        name: pkgName,
        version,
        kind: "platform-binary",
        dir: stageDir,
        relativeDir: path.relative(stagingDir, stageDir),
        binaryKind,
        binaryPath: `bin/${target.binaryName}`,
        binarySha256: await sha256File(binFilePath),
        os: [target.os],
        cpu: [target.cpu],
        publishOrder: publishOrder++,
      })
    }
  } finally {
    if (compileCurrent) {
      await rm(path.join(stagingDir, ".compile-tmp"), { recursive: true, force: true })
    }
  }

  // 3. Stage root `opentrope` wrapper package
  const rootStageDir = path.join(stagingDir, "opentrope")
  const rootBinDir = path.join(rootStageDir, "bin")
  await mkdir(rootBinDir, { recursive: true })

  const opentropeBinSrc = path.join(REPO_ROOT, "packages", "cli", "bin", "opentrope.cjs")
  const otrBinSrc = path.join(REPO_ROOT, "packages", "cli", "bin", "otr.cjs")
  await cp(opentropeBinSrc, path.join(rootBinDir, "opentrope.cjs"))
  await cp(otrBinSrc, path.join(rootBinDir, "otr.cjs"))
  await chmod(path.join(rootBinDir, "opentrope.cjs"), 0o755)
  await chmod(path.join(rootBinDir, "otr.cjs"), 0o755)

  await writeFile(path.join(rootStageDir, "LICENSE"), licenseText, "utf8")
  await writeFile(path.join(rootStageDir, "NOTICE"), noticeText, "utf8")
  await writeFile(path.join(rootStageDir, "README.md"), buildRootCliReadme(version), "utf8")

  const optionalDependencies: Record<string, string> = {}
  for (const target of PLATFORM_TARGETS) {
    optionalDependencies[`@opentrope/cli-${target.id}`] = version
  }

  const rootCliManifest: PackageManifestJson = {
    name: "opentrope",
    version,
    description: "OpenTrope — Open-source AI writing & interactive roleplay agent",
    license: REQUIRED_LICENSE,
    homepage: HOMEPAGE_URL,
    repository: {
      type: "git",
      url: REPOSITORY_URL,
    },
    bugs: {
      url: BUGS_URL,
    },
    keywords: ["opentrope", "ai", "writing", "novel", "roleplay", "sillytavern", "lorebook", "cli", "tui"],
    bin: {
      opentrope: "bin/opentrope.cjs",
      otr: "bin/otr.cjs",
    },
    files: ["bin", "LICENSE", "NOTICE", "README.md"],
    os: ["darwin", "linux", "win32"],
    cpu: ["arm64", "x64"],
    engines: {
      node: ">=18.0.0",
    },
    optionalDependencies,
    publishConfig: {
      access: "public",
    },
  }

  await writeFile(path.join(rootStageDir, "package.json"), JSON.stringify(rootCliManifest, null, 2) + "\n", "utf8")

  records.push({
    name: "opentrope",
    version,
    kind: "root-cli",
    dir: rootStageDir,
    relativeDir: path.relative(stagingDir, rootStageDir),
    binaryKind: "n/a",
    os: ["darwin", "linux", "win32"],
    cpu: ["arm64", "x64"],
    publishOrder: publishOrder++,
  })

  // 4. Validate every staged package & optionally run npm pack --dry-run / --pack
  const npmCacheDir = path.join(os.tmpdir(), `opentrope-npm-pack-cache-${process.pid}`)
  const tarballsDir = packTarballs ? path.join(stagingDir, "tarballs") : undefined
  if (tarballsDir) await mkdir(tarballsDir, { recursive: true })

  try {
    for (const record of records) {
      await validateStagedPackage(record, version)
      if (dryRun || packTarballs) {
        record.dryRunPack = await runNpmPackDryRun(record, {
          packDestination: packTarballs ? tarballsDir : undefined,
          npmCacheDir,
        })
      }
    }
  } finally {
    await rm(npmCacheDir, { recursive: true, force: true })
  }

  const manifest: PackManifest = {
    version,
    license: REQUIRED_LICENSE,
    stagedAt: new Date().toISOString(),
    stagingDir,
    packages: records,
  }

  await writeFile(path.join(stagingDir, "pack-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8")
  return manifest
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function printSummary(manifest: PackManifest, options: PackOptions): void {
  if (options.json) {
    console.log(JSON.stringify(manifest, null, 2))
    return
  }

  const modeLabel = options.packTarballs ? "PACK" : options.dryRun ? "DRY-RUN" : "STAGE"
  console.log(`\n=== OpenTrope npm packaging [${modeLabel}] v${manifest.version} (${manifest.license}) ===`)
  console.log(`Staging dir: ${manifest.stagingDir}\n`)

  for (const pkg of manifest.packages) {
    const binStatus = pkg.kind === "platform-binary" ? ` [binary:${pkg.binaryKind}]` : ""
    const packInfo = pkg.dryRunPack
      ? ` -> ${pkg.dryRunPack.filename} (${pkg.dryRunPack.entryCount} files, ${formatBytes(pkg.dryRunPack.size)} tar / ${formatBytes(pkg.dryRunPack.unpackedSize)} unpacked)`
      : ""
    console.log(
      `  [${String(pkg.publishOrder).padStart(2, "0")}] OK  ${pkg.name}@${pkg.version}${binStatus}${packInfo}`,
    )
  }

  const compiledCount = manifest.packages.filter((p) => p.binaryKind === "compiled").length
  const stubCount = manifest.packages.filter((p) => p.binaryKind === "stub").length
  console.log(
    `\nValidated ${manifest.packages.length} packages (0 workspace:* leaks, 0 catalog: leaks, 0 missing entrypoints, all ${manifest.license}).`,
  )
  console.log(`Platform binaries: ${compiledCount} compiled, ${stubCount} dry-run stub(s).`)
}

function printUsage(): void {
  console.log(`Usage: bun run script/opentrope-pack.ts [options]

Stages all 10 OpenTrope npm packages under dist/npm/ (gitignored) and validates
publish metadata, AGPL-3.0-only license, bin paths, entrypoints, and zero
workspace:/catalog: leaks.

Options:
  --dry-run               Run \`npm pack --dry-run\` and verify every staged tarball
  --pack                  Create .tgz tarballs under dist/npm/tarballs/
  --compile-current       Compile the real Bun CLI binary for the current host platform
  --binaries-dir <dir>    Import prebuilt platform binaries from a CI artifact directory
  --version <semver>      Override target version (default: root package.json version)
  --out <dir>             Override staging directory (default: dist/npm)
  --json                  Print machine-readable JSON manifest summary
  -h, --help              Show this help`)
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      "dry-run": { type: "boolean", default: false },
      pack: { type: "boolean", default: false },
      "compile-current": { type: "boolean", default: false },
      "binaries-dir": { type: "string" },
      version: { type: "string" },
      out: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
  })

  if (values.help) {
    printUsage()
    process.exit(0)
  }

  const options: PackOptions = {
    version: values.version,
    outDir: values.out,
    dryRun: values["dry-run"],
    packTarballs: values.pack,
    compileCurrent: values["compile-current"],
    binariesDir: values["binaries-dir"],
    json: values.json,
  }

  const manifest = await stageAllPackages(options)
  printSummary(manifest, options)
}
