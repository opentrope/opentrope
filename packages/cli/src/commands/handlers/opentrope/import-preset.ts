import { Effect, Option } from "effect"
import fs from "node:fs"
import path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import {
  invokeOpenTrope,
  resolveCliDir,
  resolveExistingLocalFile,
  resolveOpenTropeTarget,
  tryCliSync,
  withCliErrorHandling,
  writeCliOutput,
  type ImportPresetRequest,
  type ImportPresetResponse,
} from "./client"

export function buildImportPresetRequest(
  input: Runtime.Input<typeof Commands.commands["import-preset"]>,
  options: { readonly cwd?: string; readonly inlineRemoteFiles?: boolean } = {},
): ImportPresetRequest {
  const cwd = options.cwd ?? process.cwd()
  const dir = resolveCliDir(input.dir, cwd)
  const absFile = resolveExistingLocalFile(input.file, "Preset file", cwd)
  const providerId = Option.getOrUndefined(input.provider)
  const modelGlob = Option.getOrUndefined(input.modelGlob)

  return {
    dir,
    ...(options.inlineRemoteFiles
      ? {
          fileName: path.basename(absFile),
          presetJson: fs.readFileSync(absFile, "utf-8"),
        }
      : {
          file: absFile,
        }),
    providerId,
    modelGlob,
  }
}

export function formatImportPresetOutput(result: ImportPresetResponse): string[] {
  const lines = [
    `Imported SillyTavern preset: ${result.presetName} (${result.presetId})`,
    `  Saved to:      ${result.savedPath}`,
    `  Prompt blocks: ${result.promptCount}`,
    `  Regex scripts: ${result.regexScriptCount}`,
  ]

  const samplingParts: string[] = []
  if (result.sampling.temperature !== undefined) samplingParts.push(`temp=${result.sampling.temperature}`)
  if (result.sampling.top_p !== undefined) samplingParts.push(`top_p=${result.sampling.top_p}`)
  if (result.sampling.top_k !== undefined) samplingParts.push(`top_k=${result.sampling.top_k}`)
  if (result.sampling.max_tokens !== undefined) samplingParts.push(`max_tokens=${result.sampling.max_tokens}`)
  if (samplingParts.length > 0) {
    lines.push(`  Sampling:      ${samplingParts.join(", ")}`)
  }

  if (result.binding) {
    lines.push(
      `  Binding:       (${result.binding.provider_id}, ${result.binding.model_glob}) -> ${result.binding.preset}`,
    )
    if (result.configPath) {
      lines.push(`  Config:        ${result.configPath}`)
    }
  }
  return lines
}

const run = Effect.fn("cli.opentrope.import-preset")(function* (
  input: Runtime.Input<typeof Commands.commands["import-preset"]>,
) {
  const target = yield* resolveOpenTropeTarget()
  const request = yield* tryCliSync(() =>
    buildImportPresetRequest(input, { inlineRemoteFiles: target.isRemote }),
  )
  const result = yield* invokeOpenTrope(target, (service) => service.importPreset(request))
  writeCliOutput(input.json, result, formatImportPresetOutput(result))
})

export default Runtime.handler(Commands.commands["import-preset"], (input) => withCliErrorHandling(run(input)))
