export * as Host from "./host.js"

import { existsSync, readFileSync, realpathSync } from "node:fs"
import path from "node:path"
import { Option, Schema } from "effect"
import { importModule, resolveModule } from "@opencode/util/runtime-import"

export interface Target {
  readonly directory: string
  readonly name?: string
}

export interface Entrypoints {
  readonly server?: string
  readonly tui?: string
  readonly rpc?: string
  /**
   * The prebuilt CommonJS GUI bundle (`./gui-experimental`, or `gui-experimental.cjs` or `gui-experimental.js` in a
   * local directory without `exports`). Each desktop app window runs its default export; the desktop app's main
   * process runs its `main` export.
   */
  readonly gui?: string
}

const MISSING_CODES = new Set([
  "ENOENT",
  "ENOTDIR",
  "MODULE_NOT_FOUND",
  "ERR_MODULE_NOT_FOUND",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_UNSUPPORTED_DIR_IMPORT",
])

export function resolve(input: Target): Entrypoints {
  // Canonicalize before calling the runtime resolver so Bun.resolveSync does not cache a symlinked directory's
  // target for the life of the process and return stale entrypoints after a retarget.
  const directory = realDirectory(input.directory)
  if (directory === undefined) return { server: undefined, tui: undefined, rpc: undefined, gui: undefined }
  // A local directory whose package.json names the package and maps `exports` resolves through them, like the
  // published package; without them it uses the conventional file names at its root. A named package without
  // matching self-referencing `exports` keeps its input path so a symlinked `node_modules/<name>` still resolves.
  const manifest = packageManifest(directory)
  const selfName = typeof manifest?.name === "string" && manifest.exports != null ? manifest.name : undefined
  const name = input.name || selfName
  const target: Target =
    input.name && selfName !== input.name ? input : { directory, ...(name !== undefined ? { name } : {}) }
  const entry = (subpaths: readonly string[]) => {
    for (const subpath of subpaths) {
      const specifier = target.name
        ? [target.name, subpath].filter(Boolean).join("/")
        : path.resolve(target.directory, subpath || "index")
      try {
        return resolveModule(specifier, target.directory)
      } catch (error) {
        if (!isMissing(error)) throw error
      }
    }
    return undefined
  }
  return {
    server: entry(["server", ""]),
    tui: entry(["tui"]),
    rpc: entry(["rpc"]),
    // The app evaluates the bundle as CommonJS text, so a TypeScript source or an ES module is never a GUI entry.
    gui: [target.name ? entry(["gui-experimental"]) : entry(["gui-experimental.cjs", "gui-experimental.js"])].find(
      (file) => file && /\.c?js$/.test(file),
    ),
  }
}

export function load(entrypoint: string): Promise<unknown> {
  return importModule(entrypoint)
}

/**
 * The id of a plugin without a server part: its package name, or a local directory's name when it has no
 * package.json name. A server part names its plugin in `Plugin.define` instead.
 */
export function packageID(target: Target) {
  if (target.name) return target.name
  const name = packageManifest(target.directory)?.name
  return typeof name === "string" && name ? name : path.basename(target.directory)
}

// The fields resolution reads from a local directory's package.json.
const Manifest = Schema.fromJsonString(
  Schema.Struct({ name: Schema.optional(Schema.Unknown), exports: Schema.optional(Schema.Unknown) }),
)

// A package.json that is not a JSON object counts as missing, so one broken plugin directory never stops the rest
// from resolving: it falls back to the conventional root file names.
function packageManifest(directory: string) {
  const file = path.join(directory, "package.json")
  if (!existsSync(file)) return undefined
  return Option.getOrUndefined(Schema.decodeUnknownOption(Manifest)(readFileSync(file, "utf8")))
}

function realDirectory(directory: string) {
  try {
    return realpathSync(directory)
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

function isMissing(error: unknown) {
  return error instanceof Error && "code" in error && MISSING_CODES.has(String(error.code))
}
