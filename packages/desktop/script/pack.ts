#!/usr/bin/env bun
import { $ } from "bun"
import { cp, mkdir, readdir, rm } from "node:fs/promises"
import path from "node:path"
import { getCurrentCli, resolveChannel } from "./utils"

// Packages the built app (out/) for OPENCODE_TARGET into dist/desktop at the repository root, unsigned:
// macOS: ad-hoc signed .dmg + .zip. Windows: unsigned NSIS -setup.exe + portable .zip. Linux: AppImage, deb, rpm.
// Never generates app-update.yml so electron-updater cannot overwrite OpenTrope from any remote feed.
const dir = path.resolve(import.meta.dir, "..")

const out = path.resolve(dir, "../../dist/desktop")

const cli = getCurrentCli()

const os =
  new Map<string, "mac" | "win">([
    ["darwin", "mac"],
    ["win32", "win"],
  ]).get(cli.os) ?? "linux"

const app = process.env.OPENCODE_DESKTOP_APP

const flags = [`--${os}`, `--${cli.cpu}`, "--publish", "never", "--config", "electron-builder.config.ts"]

process.chdir(dir)

await rm("dist", { recursive: true, force: true })

await rm(out, { recursive: true, force: true })

await mkdir(out, { recursive: true })

if (app) {
  await $`bun ./script/copy-icons.ts ${resolveChannel()}`
  await $`bunx electron-builder ${flags} --prepackaged ${app}`
} else if (os === "mac") {
  await $`bunx electron-builder ${flags} -c.mac.identity=null`
} else {
  await $`bunx electron-builder ${flags}`
}

const artifactPatterns = {
  mac: /\.(dmg|zip)$/,
  win: /\.(exe|zip)$/,
  linux: /\.(AppImage|deb|rpm)$/,
} as const

const allowed = artifactPatterns[os]

const entries = (await readdir("dist")).filter((file) => allowed.test(file) && !file.endsWith(".blockmap"))

if (entries.length === 0) throw new Error(`Expected packaged ${os}/${cli.cpu} artifacts in ${path.join(dir, "dist")}`)

await Promise.all(entries.map((file) => cp(path.join("dist", file), path.join(out, file))))

console.log(`Packaged OpenTrope desktop (${os}/${cli.cpu}) to ${out}: ${entries.join(", ")}`)
