import { Effect, Option } from "effect"
import path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import {
  invokeOpenTrope,
  resolveCliDir,
  resolveOpenTropeTarget,
  withCliErrorHandling,
  writeCliOutput,
  type InitWorkspaceRequest,
  type InitWorkspaceResponse,
} from "./client"

export function buildInitRequest(
  input: Runtime.Input<typeof Commands.commands.init>,
  cwd = process.cwd(),
): InitWorkspaceRequest {
  const dir = resolveCliDir(input.dir, cwd)
  const bookTitle = Option.getOrUndefined(input.bookTitle)?.trim()
  const title = bookTitle || path.basename(dir) || "未命名书目"

  return {
    dir,
    title,
    genre: Option.getOrUndefined(input.genre),
    platform: Option.getOrUndefined(input.platform),
    mode: input.mode,
    protagonistName: Option.getOrUndefined(input.protagonist),
    force: input.force,
  }
}

export function formatInitOutput(result: InitWorkspaceResponse): string[] {
  const lines = [
    `Initialized OpenTrope ${result.format} book workspace: ${result.title}`,
    `  Directory:  ${result.dir}`,
    `  Genre:      ${result.genre}`,
    `  Platform:   ${result.platform}`,
    `  Config:     ${result.configPath}`,
  ]
  if (result.stateDbPath) lines.push(`  State DB:   ${result.stateDbPath}`)
  if (result.variablesPath) lines.push(`  Variables:  ${result.variablesPath}`)
  lines.push(`  Files:      ${result.createdFiles.length} created/updated`)
  return lines
}

const run = Effect.fn("cli.opentrope.init")(function* (input: Runtime.Input<typeof Commands.commands.init>) {
  const request = buildInitRequest(input)
  const target = yield* resolveOpenTropeTarget()
  const result = yield* invokeOpenTrope(target, (service) => service.init(request))
  writeCliOutput(input.json, result, formatInitOutput(result))
})

export default Runtime.handler(Commands.commands.init, (input) => withCliErrorHandling(run(input)))
