import { Effect, Option } from "effect"
import fs from "node:fs"
import path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { OPENCODE_VERSION } from "../../../version"
import {
  invokeOpenTrope,
  resolveCliDir,
  resolveOpenTropeTarget,
  tryCliSync,
  withCliErrorHandling,
  writeCliOutput,
  type PackLevelDto,
  type PackWorkspaceRequest,
  type PackWorkspaceResponse,
} from "./client"

export function buildPackRequest(
  input: Runtime.Input<typeof Commands.commands.pack>,
  cwd = process.cwd(),
): PackWorkspaceRequest {
  if (input.includeManuscript && input.full) {
    throw new Error("--include-manuscript and --full cannot be combined; use --full for a complete backup including manuscript and state.")
  }

  const dir = resolveCliDir(input.dir, cwd)
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`Workspace directory not found: ${dir}`)
  }

  const level: PackLevelDto = input.full ? "full" : input.includeManuscript ? "manuscript" : "share"
  const rawOut = Option.getOrUndefined(input.out)
  const outPath = rawOut ? path.resolve(cwd, rawOut) : undefined

  return {
    dir,
    level,
    ...(outPath ? { outPath } : {}),
    ...(OPENCODE_VERSION !== "local" ? { opentropeVersion: OPENCODE_VERSION } : {}),
  }
}

export function formatPackOutput(result: PackWorkspaceResponse): string[] {
  const lines = [
    `Packed OpenTrope workspace "${result.manifest.title}" (${result.level})`,
    `  Workspace:   ${result.dir}`,
    `  Output:      ${result.outPath}`,
    `  Files:       ${result.manifest.files.length} archived (+ manifest.json)`,
    `  Size:        ${result.archiveBytes.toLocaleString("en-US")} bytes`,
  ]
  if (result.manifest.stripped.length > 0) {
    lines.push(`  Stripped:    ${result.manifest.stripped.join(", ")}`)
  }
  return lines
}

const run = Effect.fn("cli.opentrope.pack")(function* (
  input: Runtime.Input<typeof Commands.commands.pack>,
) {
  const target = yield* resolveOpenTropeTarget()
  const request = yield* tryCliSync(() => buildPackRequest(input))
  const localOutPath = target.isRemote ? request.outPath : undefined
  const dispatchRequest: PackWorkspaceRequest = target.isRemote
    ? { ...request, outPath: undefined, includePayload: true }
    : request

  const result = yield* invokeOpenTrope(target, (service) => service.pack(dispatchRequest))

  let finalResult = result
  if (target.isRemote && result.archiveBase64) {
    const dest = localOutPath ?? path.resolve(process.cwd(), path.basename(result.outPath))
    yield* tryCliSync(() => {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, Buffer.from(result.archiveBase64!, "base64"))
    })
    finalResult = { ...result, outPath: dest, archiveBase64: undefined }
  }

  writeCliOutput(input.json, finalResult, formatPackOutput(finalResult))
})

export default Runtime.handler(Commands.commands.pack, (input) => withCliErrorHandling(run(input)))
