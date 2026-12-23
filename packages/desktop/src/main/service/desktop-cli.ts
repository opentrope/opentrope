export * as DesktopCli from "./desktop-cli"

import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { promisify } from "node:util"
import { app } from "electron"
import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { DesktopPaths } from "../paths"
import { BUNDLED_CLI_VERSION_KEY } from "../storage/keys"
import { getStore } from "../storage/store"
import { parseCliVersion, stageName } from "./cli-version"
import { DesktopCliState } from "./desktop-cli-state"

const execFileAsync = promisify(execFile)

// The first `--version` after an update can take several seconds while antivirus scans the executable.
const RUN_TIMEOUT_MS = 30_000

export interface Resolved {
  readonly version: string
  readonly command: readonly string[]
  readonly binary?: string
}

export interface Interface {
  readonly resolve: Effect.Effect<Resolved>
  readonly install: Effect.Effect<string, Error>
}

export class Service extends Context.Service<Service, Interface>()("opencode/desktop/DesktopCli") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>()

    // A failed lookup (for example a stage copy that antivirus held open) runs again on the next use.
    const resolve = yield* DesktopCliState.make(make().pipe(Effect.provide(context), Effect.orDie))

    const install = Effect.gen(function* () {
      if (process.platform !== "darwin") return yield* Effect.fail(new Error("CLI installation requires macOS"))
      const cli = yield* resolve

      if (!cli.binary) return yield* Effect.fail(new Error("Bundled CLI executable is unavailable"))
      const home = app.getPath("home")

      return yield* installForUser(cli.binary, home).pipe(Effect.provide(context))
    })

    return Service.of({ resolve, install })
  }),
)

const make = Effect.fn("DesktopCli.resolve")(function* () {
  const development = !app.isPackaged && process.env.OPENCODE_DESKTOP_CLI_DEV
  const version = process.env.OPENTROPE_VERSION ?? process.env.OPENCODE_VERSION ?? "local"

  const cli = development
    ? {
        version,
        // Bun's transpiler cache key includes the define table, and the dev version changes on every
        // run. Reading it from the inherited environment keeps the define fixed and the cache warm.
        command: [
          "bun",
          "run",
          "--cwd",
          development,
          "--define=OPENCODE_VERSION=process.env.OPENCODE_VERSION",
          "src/index.ts",
        ],
        binary: undefined,
      }
    : yield* resolveBundledCli(!app.isPackaged && process.env.OPENCODE_DESKTOP_ISOLATED_SERVER === "1")

  return cli satisfies Resolved
})

const resolveBundledCli = Effect.fn("DesktopCli.resolveBundled")(function* (isolated: boolean) {
  const path = yield* Path.Path
  const paths = yield* DesktopPaths.resolve

  const bundled = app.isPackaged
    ? path.join(process.resourcesPath, executableName())
    : path.join(paths.developmentResourcesRoot, isolated ? developmentExecutableName() : executableName())

  yield* Effect.logInfo("OpenTrope CLI executable resolved", { bundled, packaged: app.isPackaged })
  const version = yield* bundledVersion(bundled)
  const binary = app.isPackaged || isolated ? yield* installCli(bundled, version) : bundled

  return { version, binary, command: [binary] }
})

// Spawning the bundled executable for `--version` costs ~400 ms of startup on a 200 MB binary (and
// several seconds on the first launch after an update, while the antivirus scans it). The build
// writes the version next to the executable, so a packaged app never spawns; the per-identity cache
// covers executables that arrived without that file.
const bundledVersion = Effect.fn("DesktopCli.bundledVersion")(function* (bundled: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  // Synchronous on purpose: this sits on the path to the first window's IPC port, and a queued
  // async read waits behind everything else the main thread is doing at that moment.
  const shipped = yield* Effect.sync(() => {
    try {
      return readFileSync(path.join(path.dirname(bundled), "opentrope-cli.version"), "utf8").trim()
    } catch {
      return ""
    }
  })

  if (shipped) {
    yield* Effect.logInfo("OpenTrope CLI version bundled", { version: shipped })

    return shipped
  }

  const stat = yield* fs.stat(bundled).pipe(Effect.orElseSucceed(() => undefined))
  const identity = stat ? `${stat.size}:${Option.getOrUndefined(stat.mtime)?.getTime() ?? ""}` : undefined
  const store = getStore()
  const cached = Option.getOrUndefined(Schema.decodeUnknownOption(VersionCache)(store.get(BUNDLED_CLI_VERSION_KEY)))

  if (identity && cached?.path === bundled && cached.identity === identity) {
    yield* Effect.logInfo("OpenTrope CLI version reused", { version: cached.version })

    return cached.version
  }

  const version = parseCliVersion(yield* run(bundled, ["--version"]))

  if (identity)
    store.set(BUNDLED_CLI_VERSION_KEY, { path: bundled, identity, version } satisfies typeof VersionCache.Type)

  return version
})

const VersionCache = Schema.Struct({ path: Schema.String, identity: Schema.String, version: Schema.String })

const ExecFailure = Schema.Struct({ stdout: Schema.optional(Schema.String), stderr: Schema.optional(Schema.String) })

const installCli = Effect.fn("DesktopCli.install")(function* (source: string, version: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  // x64 and ARM64 installers share userData on Windows ARM64, so a same-version switch must not reuse the other copy.
  const stage = stageName(version)
  const directory = path.join(app.getPath("userData"), "cli", stage)
  const destination = path.join(directory, executableName())

  if (existsSync(destination)) {
    yield* Effect.logInfo("OpenTrope CLI staged executable reused", { path: destination, version })

    return destination
  }

  const temp = destination + `.${process.pid}.tmp`
  yield* fs.makeDirectory(directory, { recursive: true })
  yield* fs.copyFile(source, temp)

  if (process.platform !== "win32") yield* fs.chmod(temp, 0o755)
  yield* fs
    .rename(temp, destination)
    .pipe(Effect.catch((error) => fs.remove(temp, { force: true }).pipe(Effect.andThen(Effect.fail(error)))))
  yield* Effect.logInfo("OpenTrope CLI executable staged", { source, path: destination, version })

  return destination
})

const run = Effect.fn("DesktopCli.run")(function* (binary: string, args: string[]) {
  yield* Effect.logInfo("OpenTrope CLI command started", { binary, args })

  const result = yield* Effect.tryPromise(() =>
    execFileAsync(binary, args, { windowsHide: true, timeout: RUN_TIMEOUT_MS }),
  ).pipe(
    Effect.tapError((error) => {
      const output = Option.getOrUndefined(Schema.decodeUnknownOption(ExecFailure)(error.cause))

      return Effect.logError("OpenTrope CLI command failed", {
        args,
        error: error.cause instanceof Error ? error.cause.message : String(error.cause),
        stdout: output?.stdout?.trim() ?? "",
        stderr: output?.stderr?.trim() ?? "",
      })
    }),
  )

  const stdout = result.stdout.trim()
  const stderr = result.stderr.trim()
  yield* Effect.logInfo("OpenTrope CLI command completed", { args, stdout, stderr })

  return stdout
})

const installForUser = Effect.fn("DesktopCli.installForUser")(function* (binary: string, home: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const binDir = path.join(home, ".opentrope", "bin")
  const target = path.join(binDir, "opentrope")
  const alias = path.join(binDir, "otr")
  const temp = `${target}.${process.pid}.tmp`

  const toError = (error: { readonly message: string }) =>
    error instanceof Error ? error : new Error(error.message)

  yield* fs.makeDirectory(binDir, { recursive: true }).pipe(Effect.mapError(toError))
  yield* fs.copyFile(binary, temp).pipe(Effect.mapError(toError))
  yield* fs.chmod(temp, 0o755).pipe(Effect.mapError(toError))
  yield* fs
    .rename(temp, target)
    .pipe(
      Effect.catch((error) => fs.remove(temp, { force: true }).pipe(Effect.andThen(Effect.fail(error)))),
      Effect.mapError(toError),
    )

  yield* fs.remove(alias, { force: true }).pipe(Effect.catch(() => Effect.void))
  yield* fs.symlink("opentrope", alias).pipe(Effect.catch(() => Effect.void))

  yield* ensureShellPath(fs, path, home, binDir).pipe(
    Effect.catch((error) => Effect.logWarning("failed to update shell PATH for OpenTrope CLI", { error })),
  )

  return target
})

function ensureShellPath(fs: FileSystem.FileSystem, path: Path.Path, home: string, binDir: string) {
  return Effect.gen(function* () {
    const shellName = path.basename(process.env.SHELL ?? "")

    if (shellName === "fish") {
      const configDir = path.join(home, ".config", "fish")
      const config = path.join(configDir, "config.fish")
      const existing = yield* fs.readFileString(config).pipe(Effect.orElseSucceed(() => ""))

      if (existing.includes(".opentrope/bin")) return
      yield* fs.makeDirectory(configDir, { recursive: true })
      const line = `\n# OpenTrope\nfish_add_path "${binDir}"\n`
      yield* fs.writeFileString(config, existing + line)

      return
    }

    const profile =
      shellName === "bash"
        ? existsSync(path.join(home, ".bash_profile"))
          ? path.join(home, ".bash_profile")
          : path.join(home, ".bashrc")
        : path.join(home, ".zshrc")

    const existing = yield* fs.readFileString(profile).pipe(Effect.orElseSucceed(() => ""))

    if (existing.includes(".opentrope/bin")) return
    const line = `\n# OpenTrope\nexport PATH="$HOME/.opentrope/bin:$PATH"\n`
    yield* fs.writeFileString(profile, existing + line)
  })
}

function executableName() {
  return process.platform === "win32" ? "opentrope-cli.exe" : "opentrope-cli"
}

function developmentExecutableName() {
  return process.platform === "win32" ? "opentrope-cli-dev.exe" : "opentrope-cli-dev"
}
