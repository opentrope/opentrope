import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export type SupportedShell = "zsh" | "bash" | "fish"

export type OtAliasStatus = "available" | "already-configured" | "conflict"

export interface RcAliasInspection {
  readonly found: boolean
  readonly pointsToOpentrope: boolean
  readonly line?: string
  readonly lineNumber?: number
}

export interface OtAvailabilityInspection {
  readonly status: OtAliasStatus
  readonly shell: SupportedShell
  readonly rcPath: string
  readonly snippet: string
  readonly conflictReason?: string
  readonly conflictPath?: string
  readonly existingLine?: string
}

export interface OtAliasApplyResult {
  readonly applied: boolean
  readonly alreadyConfigured: boolean
  readonly dryRun: boolean
  readonly inspection: OtAvailabilityInspection
}

export interface InspectOtOptions {
  readonly shell?: SupportedShell
  readonly rcPath?: string
  readonly pathEnv?: string
  readonly homeDir?: string
  readonly platform?: NodeJS.Platform
  readonly targetCommand?: string
}

export function detectShell(envShell = process.env.SHELL, platform: NodeJS.Platform = process.platform): SupportedShell {
  const base = path.basename(envShell ?? "").toLowerCase()
  if (base.includes("fish")) return "fish"
  if (base.includes("bash")) return "bash"
  if (base.includes("zsh")) return "zsh"
  return platform === "darwin" ? "zsh" : "bash"
}

export function defaultRcPath(shell: SupportedShell, homeDir = os.homedir()): string {
  switch (shell) {
    case "zsh":
      return path.join(homeDir, ".zshrc")
    case "bash":
      return path.join(homeDir, ".bashrc")
    case "fish":
      return path.join(homeDir, ".config", "fish", "config.fish")
  }
}

export function formatAliasSnippet(shell: SupportedShell, targetCommand = "opentrope"): string {
  if (shell === "fish") return `alias ot ${targetCommand}`
  return `alias ot="${targetCommand}"`
}

function isExecutableFile(filepath: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(filepath)
    if (!stat.isFile()) return false
    if (platform === "win32") return true
    fs.accessSync(filepath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findExecutableInPath(
  commandName: string,
  pathEnv = process.env.PATH ?? "",
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const delimiter = platform === "win32" ? ";" : ":"
  const extensions = platform === "win32" ? [".exe", ".cmd", ".bat", ".com", ""] : [""]
  const dirs = pathEnv.split(delimiter).filter((dir) => dir.trim().length > 0)

  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, `${commandName}${ext}`)
      if (isExecutableFile(candidate, platform)) return candidate
    }
  }
  return undefined
}

const POSIX_OT_ALIAS = /^\s*alias\s+ot\s*=\s*(.+?)\s*$/
const FISH_OT_ALIAS = /^\s*alias\s+ot(?:\s+|=)(.+?)\s*$/
const FUNCTION_OT = /^\s*(?:function\s+ot\b|ot\s*\(\s*\))/

export function inspectRcFileForAlias(rcPath: string, shell: SupportedShell): RcAliasInspection {
  if (!fs.existsSync(rcPath)) return { found: false, pointsToOpentrope: false }
  const content = fs.readFileSync(rcPath, "utf8")
  const lines = content.split(/\r?\n/)

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith("#")) continue

    const aliasMatch = shell === "fish" ? raw.match(FISH_OT_ALIAS) : raw.match(POSIX_OT_ALIAS)
    if (aliasMatch) {
      const rhs = aliasMatch[1]!.trim().replace(/^['"]|['"]$/g, "")
      const pointsToOpentrope = rhs === "opentrope" || rhs === "otr" || /\bopentrope\b/.test(rhs)
      return {
        found: true,
        pointsToOpentrope,
        line: trimmed,
        lineNumber: index + 1,
      }
    }

    if (FUNCTION_OT.test(raw)) {
      return {
        found: true,
        pointsToOpentrope: false,
        line: trimmed,
        lineNumber: index + 1,
      }
    }
  }

  return { found: false, pointsToOpentrope: false }
}

export function inspectOtAvailability(options: InspectOtOptions = {}): OtAvailabilityInspection {
  const platform = options.platform ?? process.platform
  const shell = options.shell ?? detectShell(process.env.SHELL, platform)
  const homeDir = options.homeDir ?? os.homedir()
  const rcPath = options.rcPath ?? defaultRcPath(shell, homeDir)
  const targetCommand = options.targetCommand ?? "opentrope"
  const snippet = formatAliasSnippet(shell, targetCommand)

  const rcCheck = inspectRcFileForAlias(rcPath, shell)
  if (rcCheck.found) {
    if (rcCheck.pointsToOpentrope) {
      return {
        status: "already-configured",
        shell,
        rcPath,
        snippet,
        existingLine: rcCheck.line,
      }
    }
    return {
      status: "conflict",
      shell,
      rcPath,
      snippet,
      conflictReason: `Existing shell definition in ${rcPath}:${rcCheck.lineNumber}: ${rcCheck.line}`,
      existingLine: rcCheck.line,
    }
  }

  const existingBinary = findExecutableInPath("ot", options.pathEnv, platform)
  if (existingBinary) {
    return {
      status: "conflict",
      shell,
      rcPath,
      snippet,
      conflictReason: `Command "ot" already exists on PATH at ${existingBinary}`,
      conflictPath: existingBinary,
    }
  }

  return {
    status: "available",
    shell,
    rcPath,
    snippet,
  }
}

export function applyOtAlias(
  options: InspectOtOptions & { readonly dryRun?: boolean } = {},
): OtAliasApplyResult {
  const inspection = inspectOtAvailability(options)
  const dryRun = options.dryRun === true

  if (inspection.status === "already-configured") {
    return { applied: false, alreadyConfigured: true, dryRun, inspection }
  }
  if (inspection.status === "conflict") {
    return { applied: false, alreadyConfigured: false, dryRun, inspection }
  }
  if (dryRun) {
    return { applied: false, alreadyConfigured: false, dryRun: true, inspection }
  }

  fs.mkdirSync(path.dirname(inspection.rcPath), { recursive: true })
  const existing = fs.existsSync(inspection.rcPath) ? fs.readFileSync(inspection.rcPath, "utf8") : ""
  const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : ""
  const block = `${prefix}\n# Added by OpenTrope (opentrope alias-ot)\n${inspection.snippet}\n`
  fs.appendFileSync(inspection.rcPath, block, "utf8")

  return { applied: true, alreadyConfigured: false, dryRun: false, inspection }
}
