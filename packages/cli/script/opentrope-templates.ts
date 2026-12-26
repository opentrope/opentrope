import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { gzipSync } from "node:zlib"
import type { BunPlugin } from "bun"
import {
  BUILTIN_SKILLS,
  BUILTIN_SUBAGENTS,
  TemplateLoader,
  type BundledTemplatesArchive,
} from "../../story-core/src/registry/index.ts"

export interface BundledTemplatesResult {
  readonly archive: BundledTemplatesArchive
  readonly fileCount: number
  readonly skillCount: number
  readonly subagentCount: number
  readonly longGenreCount: number
  readonly shortGenreCount: number
  readonly referenceCount: number
}

function collectTemplateFiles(rootDir: string): Record<string, string> {
  const files: Record<string, string> = {}

  function walk(currentDir: string, relPrefix: string) {
    const entries = readdirSync(currentDir, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.name === ".DS_Store") continue
      const absPath = path.join(currentDir, entry.name)
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        walk(absPath, relPath)
        continue
      }
      if (entry.isFile()) {
        files[relPath] = readFileSync(absPath, "utf-8")
      }
    }
  }

  walk(rootDir, "")
  return files
}

export function buildBundledOpenTropeTemplates(templatesRoot?: string): BundledTemplatesResult {
  const root = path.resolve(templatesRoot ?? path.resolve(import.meta.dirname, "../../story-core/templates/oh-story"))
  const files = collectTemplateFiles(root)
  const expectedSkills = Object.keys(BUILTIN_SKILLS)
  const expectedSubagents = Object.keys(BUILTIN_SUBAGENTS)

  const missing: string[] = []
  for (const required of ["LICENSE.MIT", "upstream/manifest.json", "overlay/overlay-manifest.json"]) {
    if (!(required in files)) missing.push(required)
  }
  for (const skill of expectedSkills) {
    const upstreamPath = `upstream/${skill}/SKILL.md`
    const overlayPath = `overlay/skills/${skill}.md`
    if (!(upstreamPath in files)) missing.push(upstreamPath)
    if (!(overlayPath in files)) missing.push(overlayPath)
  }
  for (const agent of expectedSubagents) {
    const upstreamPath = `upstream/story-setup/references/templates/agents/${agent}.md`
    const overlayPath = `overlay/agents/${agent}.md`
    if (!(upstreamPath in files)) missing.push(upstreamPath)
    if (!(overlayPath in files)) missing.push(overlayPath)
  }
  for (const genreFile of [
    "upstream/story-long-write/references/genre-styles/通用长篇.md",
    "upstream/story-short-write/references/genre-styles/通用短篇.md",
  ]) {
    if (!(genreFile in files)) missing.push(genreFile)
  }
  if (missing.length > 0) {
    throw new Error(`OpenTrope templates bundle is missing required files (${missing.length}): ${missing.join(", ")}`)
  }

  const forbidden = Object.keys(files).filter(
    (relPath) =>
      relPath.endsWith("dashboard-server.mjs") ||
      relPath.startsWith("upstream/story/assets/") ||
      relPath === "upstream/story/references/dashboard-and-update.md" ||
      relPath.startsWith("upstream/browser-cdp/"),
  )
  if (forbidden.length > 0) {
    throw new Error(
      `OpenTrope templates bundle contains excluded dashboard or retired CDP files: ${forbidden.join(", ")}`,
    )
  }

  const archive: BundledTemplatesArchive = {
    encoding: "gzip-json-base64",
    data: gzipSync(JSON.stringify(files), { level: 9 }).toString("base64"),
  }

  // Round-trip verify with the real TemplateLoader in bundled mode before embedding into the binary.
  const verifyLoader = new TemplateLoader(undefined, { bundled: archive })
  const skills = verifyLoader.listBuiltinSkillFiles()
  if (skills.length !== expectedSkills.length) {
    throw new Error(`Bundled TemplateLoader returned ${skills.length} skills, expected ${expectedSkills.length}`)
  }
  const catalog = verifyLoader.listAvailableTemplates()
  if (catalog.agents.length !== expectedSubagents.length) {
    throw new Error(`Bundled TemplateLoader returned ${catalog.agents.length} subagents, expected ${expectedSubagents.length}`)
  }
  if (catalog.longGenres.length < 38 || catalog.shortGenres.length < 24 || catalog.references.length === 0) {
    throw new Error(
      `Bundled TemplateLoader catalog is incomplete (longGenres=${catalog.longGenres.length}, shortGenres=${catalog.shortGenres.length}, references=${catalog.references.length}; expected >=38 long + >=24 short)`,
    )
  }
  for (const agent of expectedSubagents) {
    const loaded = verifyLoader.loadSubagentTemplate(agent as keyof typeof BUILTIN_SUBAGENTS)
    if (!loaded.overlayApplied || loaded.content.length < 200) {
      throw new Error(`Bundled subagent template "${agent}" failed overlay verification`)
    }
  }

  return {
    archive,
    fileCount: Object.keys(files).length,
    skillCount: skills.length,
    subagentCount: catalog.agents.length,
    longGenreCount: catalog.longGenres.length,
    shortGenreCount: catalog.shortGenres.length,
    referenceCount: catalog.references.length,
  }
}

function resolveQuickJsWasmPath(): string {
  const tavernPkg = path.resolve(import.meta.dirname, "../../tavern-compat/package.json")
  const tavernRequire = createRequire(tavernPkg)
  const quickjsEntry = tavernRequire.resolve("quickjs-emscripten")
  const quickjsRequire = createRequire(quickjsEntry)
  const variantEntry = quickjsRequire.resolve("@jitl/quickjs-wasmfile-release-sync")
  const wasmPath = path.join(path.dirname(variantEntry), "emscripten-module.wasm")
  if (!existsSync(wasmPath)) {
    throw new Error(`QuickJS WASM binary not found at resolved path: ${wasmPath}`)
  }
  return wasmPath
}

export function compiledOpenTropeTemplatesModule(archive: BundledTemplatesArchive): string {
  return `export const bundledTemplates = ${JSON.stringify(archive)}\n`
}

export function opentropeTemplatesPlugin(archive: BundledTemplatesArchive): {
  readonly plugin: BunPlugin
  readonly reset: () => void
  readonly wasLoaded: () => boolean
} {
  const contents = compiledOpenTropeTemplatesModule(archive)
  const quickJsWasmPath = resolveQuickJsWasmPath().replaceAll("\\", "/")
  const wasmContents = [
    'import { readFileSync } from "node:fs"',
    `import wasmFile from ${JSON.stringify(quickJsWasmPath)} with { type: "file" }`,
    "export const bundledQuickJsWasm = () => { const buf = readFileSync(wasmFile); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }",
    "",
  ].join("\n")
  let loaded = false
  let wasmLoaded = false
  const plugin: BunPlugin = {
    name: "opentrope-bundled-templates",
    setup(build) {
      build.onLoad({ filter: /story-core[/\\]src[/\\]registry[/\\]bundled-templates\.[jt]s$/ }, () => {
        loaded = true
        return { contents, loader: "js" }
      })
      build.onLoad({ filter: /tavern-compat[/\\]src[/\\]sandbox[/\\]bundled-wasm\.[jt]s$/ }, () => {
        wasmLoaded = true
        return { contents: wasmContents, loader: "js" }
      })
    },
  }
  return {
    plugin,
    reset: () => {
      loaded = false
      wasmLoaded = false
    },
    wasLoaded: () => loaded && wasmLoaded,
  }
}
