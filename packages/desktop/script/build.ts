#!/usr/bin/env bun
import { $ } from "bun"
import { exists } from "node:fs/promises"
import path from "node:path"
import { copyBuiltCliToResources, copyCliBinaryToResources, getCurrentCli, resolveChannel } from "./utils"
import { verifyBundles } from "./verify-bundles"

// Prepares resources/ (icons, metainfo, the bundled OpenTrope CLI sidecar) and builds the app into out/.
// Resolves the CLI from OPENTROPE_DESKTOP_CLI_BIN or ../cli/dist/cli-<target>; never downloads upstream npm CLIs.
const dir = path.resolve(import.meta.dir, "..")

const repoRoot = path.resolve(dir, "../..")

const cliRoot = path.resolve(dir, "../cli/dist")

const channel = resolveChannel()

const skipCli = process.argv.includes("--skip-cli")

process.chdir(dir)

await $`bun ./script/copy-icons.ts ${channel}`

await $`bun ./script/copy-metainfo.ts ${channel}`

if (!skipCli) {
  const explicitBin = process.env.OPENTROPE_DESKTOP_CLI_BIN?.trim()

  if (explicitBin) {
    const resolvedBin = path.resolve(repoRoot, explicitBin)
    const rootPkg: { version?: string } = await Bun.file(path.join(repoRoot, "package.json")).json()
    const version = process.env.OPENTROPE_VERSION ?? process.env.OPENCODE_VERSION ?? rootPkg.version ?? ""
    await copyCliBinaryToResources(resolvedBin, version)
  } else {
    const target = getCurrentCli()
    const targetDir = path.join(cliRoot, target.distDir)

    if (!(await exists(targetDir))) {
      throw new Error(
        `Missing compiled OpenTrope CLI sidecar for '${target.target}' at ${targetDir}. ` +
          `Build it with 'OPENCODE_TARGET=${target.target} bun run --cwd packages/cli script/build.ts --skip-web-ui' ` +
          `or set OPENTROPE_DESKTOP_CLI_BIN.`,
      )
    }

    await copyBuiltCliToResources(cliRoot)
  }
}

await $`bunx electron-vite build`

await verifyBundles(path.join(dir, "out"))
