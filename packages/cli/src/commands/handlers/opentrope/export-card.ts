import { Effect, Option } from "effect"
import fs from "node:fs"
import path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import {
  invokeOpenTrope,
  resolveExistingLocalFile,
  resolveOpenTropeTarget,
  tryCliSync,
  withCliErrorHandling,
  writeCliOutput,
  type ExportCardRequest,
  type ExportCardResponse,
} from "./client"

/**
 * Infer the book workspace root when a user passes a direct `.card.json` path inside
 * `<book>/设定/角色/*.card.json` or `<book>/设定/世界观/*.card.json`.
 */
export function inferWorkspaceRootFromCardPath(cardFilePath: string, fallbackDir: string): string {
  const parentDir = path.dirname(cardFilePath)
  const parentName = path.basename(parentDir)
  const grandParentDir = path.dirname(parentDir)
  const grandParentName = path.basename(grandParentDir)
  if ((parentName === "角色" || parentName === "世界观") && grandParentName === "设定") {
    return path.dirname(grandParentDir)
  }
  return fallbackDir
}

export function resolveExportTarget(
  targetArg: string,
  dirOpt: Option.Option<string>,
  cwd = process.cwd(),
): { readonly dir: string; readonly character?: string } {
  const explicitDir = Option.getOrUndefined(dirOpt)
  const resolvedCandidate = path.resolve(cwd, targetArg)

  if (fs.existsSync(resolvedCandidate)) {
    const stat = fs.statSync(resolvedCandidate)
    if (stat.isDirectory()) {
      return {
        dir: explicitDir ? path.resolve(cwd, explicitDir) : resolvedCandidate,
        character: undefined,
      }
    }
    if (stat.isFile()) {
      return {
        dir: explicitDir ? path.resolve(cwd, explicitDir) : inferWorkspaceRootFromCardPath(resolvedCandidate, cwd),
        character: resolvedCandidate,
      }
    }
  }

  return {
    dir: path.resolve(cwd, explicitDir ?? "."),
    character: targetArg,
  }
}

export function buildExportCardRequest(
  input: Runtime.Input<typeof Commands.commands["export-card"]>,
  cwd = process.cwd(),
): ExportCardRequest {
  const { dir, character } = resolveExportTarget(input.target, input.dir, cwd)
  const rawOut = Option.getOrUndefined(input.out)
  const outPath = rawOut ? path.resolve(cwd, rawOut) : undefined
  const rawCover = Option.getOrUndefined(input.cover)
  const coverPngPath = rawCover ? resolveExistingLocalFile(rawCover, "Cover PNG file", cwd) : undefined

  return {
    dir,
    character,
    outPath,
    format: Option.getOrUndefined(input.format),
    includeLorebook: Option.getOrUndefined(input.includeLorebook),
    coverPngPath,
  }
}

export function formatExportCardOutput(result: ExportCardResponse): string[] {
  const lines = [
    `Exported CCv3 ${result.format.toUpperCase()} character card: ${result.characterName}`,
    `  Workspace:       ${result.dir}`,
    `  Format:          ${result.format}`,
    `  Lorebook entries: ${result.includedLorebookEntries}`,
    `  Size:            ${result.byteLength.toLocaleString("en-US")} bytes`,
  ]
  if (result.outPath) {
    lines.push(`  Output file:     ${result.outPath}`)
  }
  return lines
}

const run = Effect.fn("cli.opentrope.export-card")(function* (
  input: Runtime.Input<typeof Commands.commands["export-card"]>,
) {
  const target = yield* resolveOpenTropeTarget()
  const request = yield* tryCliSync(() => buildExportCardRequest(input))
  const localOutPath = target.isRemote ? request.outPath : undefined
  const dispatchRequest: ExportCardRequest = target.isRemote
    ? { ...request, outPath: undefined, includePayload: true }
    : request

  const result = yield* invokeOpenTrope(target, (service) => service.exportCard(dispatchRequest))

  let finalResult = result
  if (target.isRemote && localOutPath) {
    yield* tryCliSync(() => {
      fs.mkdirSync(path.dirname(localOutPath), { recursive: true })
      if (result.format === "png" && result.pngBase64) {
        fs.writeFileSync(localOutPath, Buffer.from(result.pngBase64, "base64"))
      } else if (result.cardJson) {
        fs.writeFileSync(localOutPath, JSON.stringify(result.cardJson, null, 2) + "\n", "utf-8")
      }
    })
    finalResult = { ...result, outPath: localOutPath }
  }

  writeCliOutput(input.json, finalResult, formatExportCardOutput(finalResult))
})

export default Runtime.handler(Commands.commands["export-card"], (input) => withCliErrorHandling(run(input)))
