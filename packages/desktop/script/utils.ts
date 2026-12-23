import { chmod, copyFile, mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Option, Schema } from "effect"

const Manifest = Schema.fromJsonString(Schema.Struct({ version: Schema.NonEmptyString }))

export type Channel = "dev" | "beta" | "prod"

export function resolveChannel(): Channel {
  const raw = process.env.OPENCODE_CHANNEL

  if (raw === "dev" || raw === "beta" || raw === "prod") return raw

  if (raw === "latest") return "prod"

  return "dev"
}

export const CLI_BINARIES: Array<{ target: string; package: string; distDir: string; os: string; cpu: string }> = [
  {
    target: "darwin-arm64",
    package: "@opentrope/cli-darwin-arm64",
    distDir: "cli-darwin-arm64",
    os: "darwin",
    cpu: "arm64",
  },
  {
    target: "darwin-x64",
    package: "@opentrope/cli-darwin-x64",
    distDir: "cli-darwin-x64",
    os: "darwin",
    cpu: "x64",
  },
  {
    target: "windows-arm64",
    package: "@opentrope/cli-windows-arm64",
    distDir: "cli-windows-arm64",
    os: "win32",
    cpu: "arm64",
  },
  {
    target: "windows-x64",
    package: "@opentrope/cli-windows-x64",
    distDir: "cli-windows-x64",
    os: "win32",
    cpu: "x64",
  },
  {
    target: "linux-x64",
    package: "@opentrope/cli-linux-x64",
    distDir: "cli-linux-x64",
    os: "linux",
    cpu: "x64",
  },
  {
    target: "linux-arm64",
    package: "@opentrope/cli-linux-arm64",
    distDir: "cli-linux-arm64",
    os: "linux",
    cpu: "arm64",
  },
]

function nativeTarget() {
  const { platform, arch } = process

  if (platform === "darwin") return arch === "arm64" ? "darwin-arm64" : "darwin-x64"

  if (platform === "win32") return arch === "arm64" ? "windows-arm64" : "windows-x64"

  if (platform === "linux") return arch === "arm64" ? "linux-arm64" : "linux-x64"
  throw new Error(`Unsupported platform: ${platform}/${arch}`)
}

export function getCurrentCli(target = process.env.OPENCODE_TARGET ?? nativeTarget()) {
  const binaryConfig = CLI_BINARIES.find((item) => item.target === target)

  if (!binaryConfig) throw new Error(`CLI configuration not available for target '${target}'`)

  return binaryConfig
}

export function nodePtyPackage(target?: string) {
  const cli = getCurrentCli(target)

  return `@lydell/node-pty-${cli.os}-${cli.cpu}`
}

export function cliResourceDest(base = "resources/opentrope-cli", target?: string) {
  const cli = getCurrentCli(target)

  if (base.endsWith(".exe")) return base

  return cli.os === "win32" ? `${base}.exe` : base
}

export async function copyCliBinaryToResources(source: string, version: string, dest = cliResourceDest()) {
  const cleanVersion = version.trim()

  if (!cleanVersion) throw new Error(`Bundled CLI version must be non-empty for ${source}`)

  if (!(await Bun.file(source).exists())) throw new Error(`CLI sidecar binary not found: ${source}`)

  await mkdir(dirname(dest), { recursive: true })
  await copyFile(source, dest)
  await prepareCli(dest)
  await Bun.write(versionFile(dest), cleanVersion)
}

export async function copyBuiltCliToResources(root: string, dest = cliResourceDest()) {
  const cli = getCurrentCli()
  const pkg = join(root, cli.distDir)
  const exeNames = cli.os === "win32" ? ["opencode.exe", "opentrope.exe"] : ["opencode", "opentrope"]
  let source: string | undefined

  for (const name of exeNames) {
    const candidate = join(pkg, "bin", name)

    if (await Bun.file(candidate).exists()) {
      source = candidate
      break
    }
  }

  if (!source) throw new Error(`Compiled CLI binary not found in ${join(pkg, "bin")} (expected ${exeNames.join(" or ")})`)

  const manifestFile = Bun.file(join(pkg, "package.json"))

  const manifest = (await manifestFile.exists())
    ? Option.getOrUndefined(Schema.decodeUnknownOption(Manifest)(await manifestFile.text()))
    : undefined

  const version = process.env.OPENTROPE_VERSION ?? process.env.OPENCODE_VERSION ?? manifest?.version

  if (!version) throw new Error(`Bundled CLI package has no version: ${pkg}`)
  await copyCliBinaryToResources(source, version, dest)
}

export function versionFile(cli: string) {
  return join(dirname(cli), "opentrope-cli.version")
}

async function prepareCli(dest: string) {
  const { $ } = await import("bun")

  if (process.platform !== "win32") await chmod(dest, 0o755)

  if (process.platform === "darwin") await $`codesign --force --sign - ${dest}`
}

export function windowsify(path: string) {
  if (path.endsWith(".exe")) return path

  return `${path}${process.platform === "win32" ? ".exe" : ""}`
}
