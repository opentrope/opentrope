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

const SUPPORTED_EXT_RE = /\.(?:txt|md|epub|docx)$/i
const BINARY_EXT_RE = /\.(?:epub|docx)$/i

function decodeLocalTextBytes(bytes: Uint8Array, encoding: "auto" | "utf-8" | "gb18030"): string {
  if (encoding === "utf-8") return new TextDecoder("utf-8").decode(bytes)
  if (encoding === "gb18030") return new TextDecoder("gb18030").decode(bytes)
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes)
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes)
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes)
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder("gb18030").decode(bytes)
  }
}

function readRemoteDirectoryFiles(
  absDir: string,
  encoding: "auto" | "utf-8" | "gb18030",
): ImportManuscriptFileInput[] {
  const names = fs
    .readdirSync(absDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && SUPPORTED_EXT_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  if (names.length === 0) {
    throw new Error(`No supported manuscript files (.txt, .md, .epub, .docx) found in directory: ${absDir}`)
  }
  const binaryFile = names.find((name) => BINARY_EXT_RE.test(name))
  if (binaryFile) {
    throw new Error(
      `Remote directory upload does not support binary file "${binaryFile}". Import .epub/.docx files directly when targeting a remote server.`,
    )
  }
  return names.map((name) => ({
    name,
    content: decodeLocalTextBytes(new Uint8Array(fs.readFileSync(path.join(absDir, name))), encoding),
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

  const fromChapter = Option.getOrUndefined(input.fromChapter)
  const base: ImportManuscriptRequest = {
    dir,
    title: Option.getOrUndefined(input.title),
    splitRegex: Option.getOrUndefined(input.splitRegex),
    encoding: input.encoding,
    ...(input.append ? { append: true } : {}),
    ...(fromChapter !== undefined ? { fromChapter } : {}),
    protagonistName: Option.getOrUndefined(input.protagonist),
    ...(input.deterministic ? { deterministic: true } : {}),
  }

  if (options.inlineRemoteFiles) {
    if (stat.isDirectory()) {
      return {
        ...base,
        title: base.title ?? path.basename(absSource),
        manuscriptFiles: readRemoteDirectoryFiles(absSource, input.encoding),
      }
    }
    const fileName = path.basename(absSource)
    return {
      ...base,
      title: base.title ?? fileName.replace(SUPPORTED_EXT_RE, ""),
      manuscriptBase64: fs.readFileSync(absSource).toString("base64"),
      manuscriptFilename: fileName,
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

  const workspaceLine = result.initializedWorkspace
    ? "initialized (long mode)"
    : result.incremental
      ? "existing (incremental)"
      : "existing"

  const lines = [
    `Imported manuscript "${result.title}" into ${result.dir}`,
    `  Source:        ${result.sourceKind} (${result.sourceFiles.length} file${result.sourceFiles.length === 1 ? "" : "s"})`,
  ]

  if (result.detectedFormat || result.detectedEncoding) {
    const parts = [
      result.detectedFormat ? `format=${result.detectedFormat}` : "",
      result.detectedEncoding ? `encoding=${result.detectedEncoding}` : "",
    ].filter(Boolean)
    lines.push(`  Detected:      ${parts.join(", ")}`)
  }

  lines.push(
    `  Workspace:     ${workspaceLine}`,
    `  Engine:        ${engineLine}`,
    `  Chapters:      ${result.chapters.length} written & snapshotted`,
  )

  for (const ch of result.chapters) {
    const label = ch.chapterTitle
      ? `Ch.${String(ch.chapterNumber).padStart(3, "0")} ${ch.chapterTitle}`
      : `Ch.${String(ch.chapterNumber).padStart(3, "0")}`
    lines.push(`    - ${label} (${ch.charCount} chars, snap ${ch.snapshotId}) -> ${ch.relativePath}`)
  }

  if (result.skippedChapters && result.skippedChapters.length > 0) {
    lines.push(`  Skipped:       ${result.skippedChapters.length} chapter(s)`)
    for (const skipped of result.skippedChapters) {
      const label = skipped.chapterTitle
        ? `Ch.${String(skipped.chapterNumber).padStart(3, "0")} ${skipped.chapterTitle}`
        : `Ch.${String(skipped.chapterNumber).padStart(3, "0")}`
      lines.push(`    - ${label} (${skipped.reason}) -> ${skipped.relativePath}`)
    }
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
