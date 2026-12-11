import { confirm, isCancel } from "@clack/prompts"
import { Effect, Option } from "effect"
import { EOL } from "node:os"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { applyOtAlias, inspectOtAvailability, type SupportedShell } from "../../util/alias-ot"

export default Runtime.handler(
  Commands.commands["alias-ot"],
  Effect.fn("cli.alias-ot")(function* (input) {
    const shell = Option.getOrUndefined(input.shell) as SupportedShell | undefined
    const rcPath = Option.getOrUndefined(input.rc)
    const checkOnly = input.check
    const applyFlag = input.apply || input.yes

    const inspection = inspectOtAvailability({ shell, rcPath })

    if (inspection.status === "already-configured") {
      process.stdout.write(
        `Alias "ot" is already configured for OpenTrope in ${inspection.rcPath} (${inspection.existingLine}).${EOL}`,
      )
      return
    }

    if (inspection.status === "conflict") {
      process.stderr.write(
        `Cannot safely add alias "ot": ${inspection.conflictReason}.${EOL}` +
          `Use "opentrope" or the built-in short command "otr" instead.${EOL}`,
      )
      process.exitCode = 1
      return
    }

    if (checkOnly || (!applyFlag && !(process.stdin.isTTY && process.stdout.isTTY))) {
      process.stdout.write(
        `Command "ot" is available on this system.${EOL}` +
          `Suggested ${inspection.shell} alias (${inspection.rcPath}):${EOL}` +
          `  ${inspection.snippet}${EOL}` +
          `Run "opentrope alias-ot --apply" to append it automatically.${EOL}`,
      )
      return
    }

    let approved = applyFlag
    if (!approved) {
      const answer = yield* Effect.promise(() =>
        confirm({
          message: `Add \`${inspection.snippet}\` to ${inspection.rcPath}?`,
          initialValue: true,
        }),
      )
      if (isCancel(answer) || !answer) {
        process.stdout.write(`Skipped modifying ${inspection.rcPath}.${EOL}`)
        return
      }
      approved = true
    }

    if (!approved) return
    const result = applyOtAlias({ shell, rcPath, dryRun: false })
    if (result.applied) {
      process.stdout.write(
        `Added \`${result.inspection.snippet}\` to ${result.inspection.rcPath}.${EOL}` +
          `Reload your shell (e.g. \`source ${result.inspection.rcPath}\`) to activate \`ot\`.${EOL}`,
      )
    }
  }),
)
