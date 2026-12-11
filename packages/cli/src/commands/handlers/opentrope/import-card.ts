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
  type ImportCardRequest,
  type ImportCardResponse,
} from "./client"

export function buildImportCardRequest(
  input: Runtime.Input<typeof Commands.commands["import-card"]>,
  options: { readonly cwd?: string; readonly inlineRemoteFiles?: boolean } = {},
): ImportCardRequest {
  const cwd = options.cwd ?? process.cwd()
  const dir = resolveCliDir(input.dir, cwd)
  const resolvedPaths = input.files.map((file) => resolveExistingLocalFile(file, "Character card file", cwd))

  const files: ImportCardRequest["files"] = options.inlineRemoteFiles
    ? resolvedPaths.map((absPath) => ({
        fileName: path.basename(absPath),
        contentBase64: fs.readFileSync(absPath).toString("base64"),
      }))
    : resolvedPaths

  return {
    dir,
    files,
    protagonistName: Option.getOrUndefined(input.protagonist),
    routeIndex: Option.getOrUndefined(input.route),
    dedup: Option.getOrUndefined(input.dedup),
    seedChapterOutline: Option.getOrUndefined(input.seedOutline),
  }
}

export function formatImportCardOutput(result: ImportCardResponse): string[] {
  const lines = [
    `Imported ${result.cards.length} character card${result.cards.length === 1 ? "" : "s"} into ${result.dir}`,
  ]

  for (const card of result.cards) {
    const kindLabel = card.cardKind === "world_ensemble_host" ? "World/Ensemble Host" : "Single Character"
    lines.push(
      `  • ${card.name} [${kindLabel}] — ${card.lorebookEntryCount} lorebook entries, ${card.regexScriptCount} regex scripts${card.hasInitVar ? ", [initvar]" : ""}`,
    )
    if (card.greetings.length > 1) {
      const greetingList = card.greetings.map((g) => `#${g.index} ${g.label}`).join(", ")
      lines.push(`      Routes / alternate_greetings (${card.greetings.length}): ${greetingList}`)
    }
    if (card.switchGroups.length > 0) {
      const groupList = card.switchGroups.map((g) => `${g.name} (${g.kind}, ${g.options.length})`).join(", ")
      lines.push(`      Switch groups (${card.switchGroups.length}): ${groupList}`)
    }
    for (const warning of card.securityWarnings) {
      lines.push(`      Warning: ${warning}`)
    }
  }

  if (result.deduplicated && result.dedupStats) {
    lines.push(
      `  Lorebook dedup: ${result.dedupStats.commonEntriesCount} shared entries promoted, ${result.dedupStats.duplicatesRemoved} duplicates removed (${result.dedupStats.totalInputEntries} total input)`,
    )
  }
  lines.push(`  Selected route: #${result.selectedRouteIndex}`)
  if (result.outlineSeedPath) {
    lines.push(`  Outline seed:   ${result.outlineSeedPath}`)
  }
  if (result.initVarApplied) {
    lines.push("  Variables:      [initvar] applied to StoryStateStore")
  }
  lines.push(`  Written files:  ${result.writtenFiles.length}`)
  return lines
}

const run = Effect.fn("cli.opentrope.import-card")(function* (
  input: Runtime.Input<typeof Commands.commands["import-card"]>,
) {
  const target = yield* resolveOpenTropeTarget()
  const request = yield* tryCliSync(() =>
    buildImportCardRequest(input, { inlineRemoteFiles: target.isRemote }),
  )
  const result = yield* invokeOpenTrope(target, (service) => service.importCard(request))
  writeCliOutput(input.json, result, formatImportCardOutput(result))
})

export default Runtime.handler(Commands.commands["import-card"], (input) => withCliErrorHandling(run(input)))
