import path from "node:path"

const entrypoint = process.argv[1] ? path.resolve(process.argv[1]) : undefined

export function selfCommand(
  options: {
    readonly execPath?: string
    readonly execArgv?: readonly string[]
    readonly entry?: string
  } = {},
) {
  const execPath = options.execPath ?? process.execPath
  const execArgv = options.execArgv ?? process.execArgv
  const entry = options.entry ?? entrypoint
  const runtime = path.basename(execPath, path.extname(execPath)).toLowerCase()
  if (runtime !== "bun" && runtime !== "node" && runtime !== "nodejs") return [execPath]
  if (!entry) throw new Error("Failed to resolve CLI entrypoint")
  if (runtime === "node" || runtime === "nodejs") return [execPath, ...nodeFlags(execArgv), entry]
  return [execPath, ...bunFlags(execArgv), entry]
}

export function bunFlags(execArgv: readonly string[] = process.execArgv) {
  const valueFlags = new Set(["--preload", "-r", "--require", "--conditions", "--config"])
  const prefixFlags = ["--preload=", "--require=", "--conditions=", "--config="]
  return execArgv.flatMap((arg, index, args) => {
    if (index > 0 && valueFlags.has(args[index - 1])) return []
    if (valueFlags.has(arg)) return args[index + 1] ? [arg, args[index + 1]] : []
    if (prefixFlags.some((prefix) => arg.startsWith(prefix))) return [arg]
    return []
  })
}

function nodeFlags(execArgv: readonly string[] = process.execArgv) {
  return execArgv.flatMap((arg, index, args) => {
    if (index > 0 && args[index - 1] === "--conditions") return []
    if (arg === "--conditions") return args[index + 1] ? [arg, args[index + 1]] : []
    if (arg.startsWith("--conditions=")) return [arg]
    if (
      arg === "--experimental-ffi" ||
      arg === "--use-system-ca" ||
      arg === "--enable-source-maps" ||
      arg === "--no-addons"
    )
      return [arg]
    if (arg === "--no-warnings" || arg.startsWith("--disable-warning=")) return [arg]
    return []
  })
}
