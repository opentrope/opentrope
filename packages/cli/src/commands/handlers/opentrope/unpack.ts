import { isCancel, select } from "@clack/prompts"
import { Effect, Option } from "effect"
import fs from "node:fs"
import { EOL } from "node:os"
import { Commands, Server } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import {
  invokeOpenTrope,
  resolveCliDir,
  resolveExistingLocalFile,
  resolveOpenTropeTarget,
  tryCliSync,
  unpackStoryWorkspace,
  withCliErrorHandling,
  writeCliOutput,
  type UnpackWorkspaceRequest,
  type UnpackWorkspaceResponse,
} from "./client"

export type UnpackConflictAction = "overwrite" | "skip" | "overwrite_all" | "abort"

export interface UnpackPromptAdapter {
  readonly isInteractive: () => boolean
  readonly promptConflict: (relativePath: string) => Promise<UnpackConflictAction>
}

const defaultPromptAdapter: UnpackPromptAdapter = {
  isInteractive: () => Boolean(process.stdin.isTTY && process.stdout.isTTY),
  promptConflict: async (relativePath: string): Promise<UnpackConflictAction> => {
    const choice = await select({
      message: `File already exists: ${relativePath}. Overwrite?`,
      options: [
        { value: "skip", label: "Skip (N)", hint: "Keep existing file" },
        { value: "overwrite", label: "Overwrite (y)", hint: "Replace this file" },
        { value: "overwrite_all", label: "Overwrite all (a)", hint: "Replace this and all remaining conflicts" },
        { value: "abort", label: "Quit (q)", hint: "Abort unpack without writing any files" },
      ],
      initialValue: "skip",
    })
    if (isCancel(choice)) return "abort"
    if (choice === "overwrite" || choice === "overwrite_all" || choice === "abort") return choice
    return "skip"
  },
}

export function buildUnpackRequest(
  input: Runtime.Input<typeof Commands.commands.unpack>,
  options: { readonly cwd?: string; readonly inlineRemoteArchive?: boolean } = {},
): UnpackWorkspaceRequest {
  const cwd = options.cwd ?? process.cwd()
  const dir = resolveCliDir(input.dir, cwd)
  const archivePath = resolveExistingLocalFile(input.file, "Pack archive", cwd)

  return {
    dir,
    ...(options.inlineRemoteArchive
      ? { archiveBase64: Buffer.from(fs.readFileSync(archivePath)).toString("base64") }
      : { archivePath }),
    yes: input.yes,
    failOnConflict: !input.yes,
  }
}

export function formatUnpackOutput(result: UnpackWorkspaceResponse): string[] {
  if (!result.ok) {
    if (result.aborted) {
      return ["Unpack aborted by user; no files were modified."]
    }
    const lines = [
      `Refusing to overwrite ${result.conflicts.length} existing file(s) in ${result.dir}:`,
      ...result.conflicts.map((c) => `  - ${c}`),
      "Re-run interactively or pass --yes to overwrite conflicting files.",
    ]
    return lines
  }

  const lines = [
    `Unpacked "${result.manifest.title}" (${result.manifest.level}) into ${result.dir}`,
    `  Extracted:   ${result.extractedFiles.length} file(s)`,
  ]
  if (result.overwrittenFiles.length > 0) {
    lines.push(`  Overwritten: ${result.overwrittenFiles.length} file(s)`)
  }
  if (result.skippedFiles.length > 0) {
    lines.push(`  Skipped:     ${result.skippedFiles.length} file(s)`)
  }
  if (result.stateRestored) {
    lines.push("  State DB:    restored 追踪/state.db and refreshed derived views")
  } else if (result.initialVariablesSeeded) {
    lines.push("  Variables:   initialized 追踪/state.db from initial variable template")
  }
  lines.push("")
  lines.push(result.hint)
  return lines
}

export const executeUnpack = Effect.fn("cli.opentrope.unpack")(function* (
  input: Runtime.Input<typeof Commands.commands.unpack>,
  promptAdapter: UnpackPromptAdapter = defaultPromptAdapter,
) {
  const serverFlag = yield* Effect.serviceOption(Server).pipe(Effect.map(Option.flatten))
  const target = yield* resolveOpenTropeTarget()
  const useInteractiveLocal =
    !input.yes && !input.json && Option.isNone(serverFlag) && !target.isRemote && promptAdapter.isInteractive()

  const request = yield* tryCliSync(() =>
    buildUnpackRequest(input, { inlineRemoteArchive: target.isRemote }),
  )

  const result = useInteractiveLocal
    ? yield* Effect.tryPromise({
        try: () =>
          unpackStoryWorkspace(
            { ...request, failOnConflict: false },
            { onConflict: (relPath) => promptAdapter.promptConflict(relPath) },
          ),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      })
    : yield* invokeOpenTrope(target, (service) => service.unpack(request))

  if (input.json) {
    writeCliOutput(true, result, [])
    if (!result.ok) process.exitCode = result.aborted ? 130 : 1
    return
  }

  if (!result.ok) {
    process.stderr.write(formatUnpackOutput(result).join(EOL) + EOL)
    process.exitCode = result.aborted ? 130 : 1
    return
  }

  writeCliOutput(false, result, formatUnpackOutput(result))
})

export default Runtime.handler(Commands.commands.unpack, (input) => withCliErrorHandling(executeUnpack(input)))
