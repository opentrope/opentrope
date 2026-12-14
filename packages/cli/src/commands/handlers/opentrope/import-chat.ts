import { Effect, Option } from "effect"
import fs from "node:fs"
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
  type ImportChatRequest,
  type ImportChatResponse,
} from "./client"

export function buildImportChatRequest(
  input: Runtime.Input<typeof Commands.commands["import-chat"]>,
  options: { readonly cwd?: string; readonly inlineRemoteFiles?: boolean } = {},
): ImportChatRequest {
  const cwd = options.cwd ?? process.cwd()
  const dir = resolveCliDir(input.dir, cwd)
  const absFile = resolveExistingLocalFile(input.file, "Chat export file", cwd)
  const sourceFormat: "jsonl" | "txt" = absFile.toLowerCase().endsWith(".txt") ? "txt" : "jsonl"

  const rawCard = Option.getOrUndefined(input.card)
  const cardFile = rawCard ? resolveExistingLocalFile(rawCard, "Character card file", cwd) : undefined

  const rawLorebook = Option.getOrUndefined(input.lorebook)
  const lorebookFile = rawLorebook ? resolveExistingLocalFile(rawLorebook, "Lorebook file", cwd) : undefined

  return {
    dir,
    bookTitle: Option.getOrUndefined(input.title),
    ...(options.inlineRemoteFiles
      ? {
          chatContent: fs.readFileSync(absFile, "utf-8"),
        }
      : {
          file: absFile,
        }),
    sourceFormat,
    proseMode: input.mode,
    protagonistName: Option.getOrUndefined(input.protagonist),
    cardFile,
    lorebookFile,
    ...(input.deterministic ? { deterministic: true } : {}),
  }
}

export function formatImportChatOutput(result: ImportChatResponse): string[] {
  const engineLine =
    result.usedLlm === true
      ? `LLM${result.resolvedModel ? ` (${result.resolvedModel})` : ""}`
      : "deterministic (local rules)"
  const lines = [
    `Imported SillyTavern ${result.sourceFormat.toUpperCase()} chat into ${result.dir}`,
    `  Book title:     ${result.bookTitle}`,
    `  Prose mode:     ${result.proseMode}`,
    `  Engine:         ${engineLine}`,
    `  Character:      ${result.characterName}${result.cardWasReverseGenerated ? " (reverse-generated)" : ""}`,
    `  Protagonist:    ${result.protagonistName}`,
    `  Restored floor: ${result.restoredFloorCount} floors in 追踪/`,
    `  Chapters:       ${result.chapters.length}`,
  ]
  for (const ch of result.chapters) {
    lines.push(
      `    - Ch.${String(ch.chapterNumber).padStart(3, "0")} ${ch.chapterTitle} (${ch.charCount} chars, floors ${ch.sourceFloorRange[0]}..${ch.sourceFloorRange[1]}) -> ${ch.filePath}`,
    )
  }
  if (result.volumeOutlinePath) {
    lines.push(`  Volume outline: ${result.volumeOutlinePath}`)
  }
  return lines
}

const run = Effect.fn("cli.opentrope.import-chat")(function* (
  input: Runtime.Input<typeof Commands.commands["import-chat"]>,
) {
  const target = yield* resolveOpenTropeTarget()
  const request = yield* tryCliSync(() =>
    buildImportChatRequest(input, { inlineRemoteFiles: target.isRemote }),
  )
  const result = yield* invokeOpenTrope(target, (service) => service.importChat(request))
  writeCliOutput(input.json, result, formatImportChatOutput(result))
})

export default Runtime.handler(Commands.commands["import-chat"], (input) => withCliErrorHandling(run(input)))
