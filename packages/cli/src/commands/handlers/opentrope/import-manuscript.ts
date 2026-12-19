import { Effect, Option } from "effect"
import fs from "node:fs"
import path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import {
  invokeOpenTrope,
  resolveCliDir,
  resolveOpenTropeTarget,
  tryCliSync,
  withCliErrorHandling,
  writeCliOutput,
  type ImportManuscriptFileInput,
  type ImportManuscriptRequest,
  type ImportManuscriptResponse,
} from "./client"

const SUPPORTED_EXT_RE = /\.(?:txt|md)$/i

function readRemoteDirectoryFiles(absDir: string): ImportManuscriptFileInput[] {
  const names = fs
    .readdirSync(absDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && SUPPORTED_EXT_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  if (names.length === 0) {
    throw new Error(`No .txt or .md manuscript files found in directory: ${absDir}`)
  }
  return names.map((name) => ({
    name,
    content: fs.readFileSync(path.join(absDir, name), "utf-8"),
  }))
}

export function buildImportManuscriptRequest(
  input: Runtime.Input<typeof Commands.commands["import-manuscript"]>,
  options: { readonly cwd?: string; readonly inlineRemoteFiles?: boolean } = {},
): ImportManuscriptRequest {
  const cwd = options.cwd ?? process.cwd()
  const dir = resolveCliDir(input.dir, cwd)
  const absSource = path.resolve(cwd, input.source)

  if (!fs.existsSync(absSource)) {
    throw new Error(`Manuscript source not found: ${absSource}`)
  }

  const stat = fs.statSync(absSource)
  if (!stat.isFile() && !stat.isDirectory()) {
    throw new Error(`Manuscript source must be a file or directory: ${absSource}`)
  }

  const base: ImportManuscriptRequest = {
    dir,
    title: Option.getOrUndefined(input.title),
    splitRegex: Option.getOrUndefined(input.splitRegex),
    protagonistName: Option.getOrUndefined(input.protagonist),
    ...(input.deterministic ? { deterministic: true } : {}),
  }

  if (options.inlineRemoteFiles) {
    if (stat.isDirectory()) {
      return {
        ...base,
        title: base.title ?? path.basename(absSource),
        manuscriptFiles: readRemoteDirectoryFiles(absSource),
      }
    }
    return {
      ...base,
      title: base.title ?? path.basename(absSource).replace(SUPPORTED_EXT_RE, ""),
      manuscriptContent: fs.readFileSync(absSource, "utf-8"),
    }
  }

  return {
    ...base,
    source: absSource,
  }
}

export function formatImportManuscriptOutput(result: ImportManuscriptResponse): string[] {
  const engineLine = result.usedLlm
    ? `LLM chapter-extractor${result.resolvedModel ? ` (${result.resolvedModel})` : ""}`
    : "deterministic (local split only)"

  const lines = [
    `Imported manuscript "${result.title}" into ${result.dir}`,
    `  Source:        ${result.sourceKind} (${result.sourceFiles.length} file${result.sourceFiles.length === 1 ? "" : "s"})`,
    `  Workspace:     ${result.initializedWorkspace ? "initialized (long mode)" : "existing"}`,
    `  Engine:        ${engineLine}`,
    `  Chapters:      ${result.chapters.length} written & snapshotted`,
  ]

  for (const ch of result.chapters) {
    const label = ch.chapterTitle ? `Ch.${String(ch.chapterNumber).padStart(3, "0")} ${ch.chapterTitle}` : `Ch.${String(ch.chapterNumber).padStart(3, "0")}`
    lines.push(`    - ${label} (${ch.charCount} chars, snap ${ch.snapshotId}) -> ${ch.relativePath}`)
  }

  if (result.reverseEngineered) {
    lines.push(`  Cards:         ${result.writtenCardFiles.length} file(s)`)
    lines.push(`  Lorebooks:     ${result.writtenLorebookFiles.length} file(s)`)
    if (result.outlinePath) {
      lines.push(`  Master outline: ${result.outlinePath}`)
    }
    if (result.variablesPath) {
      lines.push(`  Variables:     ${result.variablesPath}`)
    }
  }

  if (result.warnings.length > 0) {
    lines.push("  Warnings:")
    for (const warning of result.warnings) {
      lines.push(`    ! ${warning}`)
    }
  }

  return lines
}

const run = Effect.fn("cli.opentrope.import-manuscript")(function* (
  input: Runtime.Input<typeof Commands.commands["import-manuscript"]>,
) {
  const target = yield* resolveOpenTropeTarget()
  const request = yield* tryCliSync(() =>
    buildImportManuscriptRequest(input, { inlineRemoteFiles: target.isRemote }),
  )
  const result = yield* invokeOpenTrope(target, (service) => service.importManuscript(request))
  writeCliOutput(input.json, result, formatImportManuscriptOutput(result))
})

export default Runtime.handler(Commands.commands["import-manuscript"], (input) => withCliErrorHandling(run(input)))
