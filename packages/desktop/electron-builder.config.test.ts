import { expect, test } from "bun:test"
import { statSync } from "node:fs"
import { cp, mkdtemp, realpath, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Configuration } from "electron-builder"
import { getConfig } from "./electron-builder.config"
import { CLI_BINARIES, nodePtyPackage } from "./script/utils"
import { verifyPreviewBinding } from "./script/preview-binding"

// Use electron-builder's matcher so the tests also cover its glob and directory traversal semantics.
const { FileMatcher } = createRequire(import.meta.resolve("electron-builder"))("app-builder-lib/out/fileMatcher")

const channels = [
  { channel: "dev", appId: "com.opentrope.desktop.dev", productName: "OpenTrope Dev" },
  { channel: "beta", appId: "com.opentrope.desktop.beta", productName: "OpenTrope Beta" },
  { channel: "prod", appId: "com.opentrope.desktop", productName: "OpenTrope" },
] as const

function load(channel: string, target?: string): Configuration {
  const previous = process.env.OPENCODE_CHANNEL
  const previousTarget = process.env.OPENCODE_TARGET
  process.env.OPENCODE_CHANNEL = channel

  if (target !== undefined) process.env.OPENCODE_TARGET = target
  else delete process.env.OPENCODE_TARGET

  try {
    return getConfig()
  } finally {
    delete process.env.OPENCODE_CHANNEL
    delete process.env.OPENCODE_TARGET

    if (previous !== undefined) process.env.OPENCODE_CHANNEL = previous

    if (previousTarget !== undefined) process.env.OPENCODE_TARGET = previousTarget
  }
}

function trimFilter(dir: string, config: Configuration) {
  const patterns = Array.isArray(config.files) ? config.files.flatMap((value) => (value ? [String(value)] : [])) : []

  return new FileMatcher(dir, "", (value: string) => value, [
    "**/*",
    ...patterns.filter((value) => value.startsWith("!")),
  ]).createFilter()
}

test.each(channels)("channel identity for $channel", ({ channel, appId, productName }) => {
  const config = load(channel)
  expect(config.appId).toBe(appId)
  expect(config.productName).toBe(productName)
  // Upstream auto-update publishing is disabled so electron-builder never generates app-update.yml.
  expect(config.publish).toBeNull()
  expect(config.protocols).toEqual({ name: productName, schemes: ["opentrope"] })
  expect(config.extraMetadata?.desktopName).toBe(`${appId}.desktop`)
  expect(config.linux?.executableName).toBe(appId.replace(/\.desktop$/, ""))
  expect(config.linux?.executableName).not.toMatch(/\.desktop$/)
  expect(config.linux?.syncDesktopName).toBe(true)
  expect(config.linux?.desktop?.entry?.StartupWMClass).toBe(appId)

  for (const fpm of [config.deb?.fpm, config.rpm?.fpm]) {
    expect(fpm).toContainEqual(expect.stringContaining(`/usr/share/metainfo/${appId}.metainfo.xml`))
  }

  expect(config.rpm?.fpm?.[0]).toBe("--rpm-rpmbuild-define=_build_id_links none")
  expect(config.deb?.fpm).not.toContain("--rpm-rpmbuild-define=_build_id_links none")
})

test.each([
  { channel: "dev", inspect: false },
  { channel: "beta", inspect: true },
  { channel: "prod", inspect: false },
])("Electron fuses for $channel", ({ channel, inspect }) => {
  expect(load(channel).electronFuses).toEqual({
    enableCookieEncryption: true,
    runAsNode: false,
    enableNodeCliInspectArguments: inspect,
    resetAdHocDarwinSignature: true,
  })
})

test.each(channels)("macOS bundle and icons for $channel", async ({ channel }) => {
  const config = load(channel)
  // Always use icon.icns across all channels (never .icon Composer format which requires Xcode 26 actool).
  expect(config.mac?.icon).toBe("resources/icons/icon.icns")
  expect(config.dmg?.icon).toBe("resources/icons/icon.icns")
  expect(config.mac?.artifactName).toBe("OpenTrope-${version}-mac-${arch}.${ext}")
  expect(config.mac?.target).toEqual(["dmg", "zip"])

  for (const iconFile of ["icon.icns", "icon.ico", "icon.png", "dock.png"]) {
    const file = Bun.file(path.join(import.meta.dirname, "icons", channel, iconFile))
    expect(await file.exists(), `${channel}/${iconFile}`).toBe(true)
    expect(file.size, `${channel}/${iconFile}`).toBeGreaterThan(0)
  }

  for (const key of [
    "NSMicrophoneUsageDescription",
    "NSCameraUsageDescription",
    "NSDocumentsFolderUsageDescription",
    "NSDesktopFolderUsageDescription",
    "NSDownloadsFolderUsageDescription",
    "NSNetworkVolumesUsageDescription",
    "NSRemovableVolumesUsageDescription",
  ])
    expect(config.mac?.extendInfo?.[key], key).toMatch(/\S/)
})

test("shared packaging defaults", async () => {
  const config = load("prod")
  expect(config.mac?.sign).toBeUndefined()
  expect(config.mac?.notarize).toBeUndefined()
  expect(config.win?.signtoolOptions).toBeUndefined()
  expect(config.dmg?.sign).not.toBe(true)
  expect(config.win?.target).toEqual(["nsis", "zip"])
  expect(config.win?.artifactName).toBe("OpenTrope-${version}-win-${arch}.${ext}")
  expect(config.nsis?.artifactName).toBe("OpenTrope-${version}-win-${arch}-setup.${ext}")
  expect(config.mac?.extendInfo?.NSAutoFillRequiresTextContentTypeForOneTimeCodeOnMac).toBe(true)
  const include = path.join(import.meta.dirname, "resources/windows/installer.nsh")
  expect(config.nsis?.include).toBe(include)
  expect(await Bun.file(include).exists()).toBe(true)
  expect(config.files).toContain("!resources/opentrope-cli*")
  expect(config.extraResources).toEqual([
    { from: "resources/", to: "", filter: ["opentrope-cli", "opentrope-cli.exe", "opentrope-cli.version"] },
  ])
})

test("trims external dependencies without excluding runtime files", () => {
  const fileStats = statSync(import.meta.filename)
  const dirStats = statSync(import.meta.dirname)
  const filter = trimFilter(import.meta.dirname, load("dev"))

  for (const prefix of ["node_modules/", "node_modules/parent/node_modules/"]) {
    const included = (file: string, stats = fileStats) => filter(path.join(import.meta.dirname, prefix, file), stats)

    for (const file of [
      "electron-updater/out/main.js",
      "@zip.js/zip.js/dist/zip.js",
      ...["index.cjs", "index.min.js", "index-fflate.js", "deno.json", "eslint.config.mjs"].map(
        (name) => `@zip.js/zip.js/${name}`,
      ),
      ...["d.ts", "d.cts", "d.mts", "d.ts.map", "d.cts.map", "d.mts.map", "js.map", "cjs.map", "mjs.map"].map(
        (extension) => `unrelated/dist/index.${extension}`,
      ),
      "ajv/lib/core.ts",
      "ajv-formats/src/formats.ts",
      "js-yaml/dist/js-yaml.js",
      "js-yaml/dist/js-yaml.min.js",
      "js-yaml/dist/js-yaml.mjs.map",
      "js-yaml/bin/js-yaml.js",
    ]) {
      expect(included(file)).toBe(false)
    }

    for (const file of [
      "@zip.js/zip.js/index.js",
      "@zip.js/zip.js/lib/z-worker-inline.js",
      "ajv/dist/ajv.js",
      "ajv/dist/refs/json-schema-draft-07.json",
      "ajv-formats/dist/formats.js",
      "js-yaml/index.js",
      "js-yaml/dist/js-yaml.mjs",
      "unrelated/dist/index.js",
      "unrelated/dist/index.cjs",
      "unrelated/dist/data.json",
      "unrelated/src/index.ts",
      ...["@zip.js/zip.js", "ajv", "ajv-formats", "js-yaml"].flatMap((name) => [`${name}/package.json`, `${name}/LICENSE`]),
    ]) {
      expect(included(file)).toBe(true)
    }

    expect(included("@zip.js/zip.js/dist", dirStats)).toBe(false)
    expect(included("@zip.js/zip.js/lib", dirStats)).toBe(true)
  }

  for (const item of CLI_BINARIES) {
    const targetFilter = trimFilter(import.meta.dirname, load("prod", item.target))
    const active = nodePtyPackage(item.target)

    for (const candidate of CLI_BINARIES) {
      const pkg = nodePtyPackage(candidate.target)
      const included = targetFilter(path.join(import.meta.dirname, "node_modules", pkg, "lib/index.js"), fileStats)
      expect(included).toBe(pkg === active)
    }
  }
})

// The loader finds its binding beside it or, as an isolated install may lay it out, nested under it.
test.each([
  ["darwin", "arm64", "darwin-arm64", "beside"], ["darwin", "x64", "darwin-x64", "beside"],
  ["win32", "arm64", "win32-arm64-msvc", "beside"], ["win32", "x64", "win32-x64-msvc", "beside"],
  ["win32", "x64", "win32-x64-msvc", "nested"], ["darwin", "arm64", "darwin-arm64", "nested"],
] as const)("packaging %s/%s requires its unpacked preview addon, %s the loader", async (platform, arch, binding, layout) => {
  const resources = await realpath(await mkdtemp(path.join(os.tmpdir(), "preview-pack-")))
  const modules = path.join(resources, "app.asar.unpacked/node_modules")
  const name = `@yuuang/ffi-rs-${binding}`
  const pkg = path.join(layout === "nested" ? path.join(modules, "ffi-rs/node_modules") : modules, name)
  const addon = `ffi-rs.${binding}.node`

  try {
    await Bun.write(path.join(modules, "ffi-rs/package.json"), JSON.stringify({ main: "index.js", optionalDependencies: { [name]: "1.3.7" } }))
    await Bun.write(path.join(modules, "ffi-rs/index.js"), "module.exports = {}")
    await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ main: addon, version: "1.3.7" }))

    if (platform === process.platform && arch === process.arch) {
      const source = createRequire(import.meta.resolve("ffi-rs")).resolve(name)
      await cp(source, path.join(pkg, addon))
      await verifyPreviewBinding(resources, platform, arch)
      // A binding of another version than the loader declares is not the one it was built against.
      await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ main: addon, version: "1.3.2" }))
      await expect(verifyPreviewBinding(resources, platform, arch)).rejects.toThrow(addon)
      await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ main: addon, version: "1.3.7" }))
      await rm(path.join(pkg, addon))
    }

    await expect(verifyPreviewBinding(resources, platform, arch)).rejects.toThrow(addon)
    await Bun.write(path.join(pkg, addon), "not a native library")
    await expect(verifyPreviewBinding(resources, platform, arch)).rejects.toThrow(addon)
  } finally {
    await rm(resources, { recursive: true, force: true })
  }
})

// Linux names an open file through /proc, so a Linux package loads no binding and needs none.
test.each(["arm64", "x64"] as const)("packaging linux/%s needs no preview addon", async (arch) => {
  const resources = await realpath(await mkdtemp(path.join(os.tmpdir(), "preview-pack-")))

  try {
    await verifyPreviewBinding(resources, "linux", arch)
  } finally {
    await rm(resources, { recursive: true, force: true })
  }
})

test("the trimmed Zip.js package can still export compressed logs", async () => {
  const config = load("dev")
  const dir = await mkdtemp(path.join(os.tmpdir(), "opencode-zip-package-"))
  const source = path.dirname(fileURLToPath(import.meta.resolve("@zip.js/zip.js/package.json")))
  const filter = trimFilter(dir, config)

  try {
    await cp(source, dir, {
      recursive: true,
      filter: (file) =>
        filter(path.join(dir, "node_modules/@zip.js/zip.js", path.relative(source, file)), statSync(file)),
    })
    const zip = await import(pathToFileURL(path.join(dir, "index.js")).href)
    const writer = new zip.ZipWriter(new zip.BlobWriter("application/zip"))
    await writer.add("desktop.log", new zip.BlobReader(new Blob(["diagnostic log\n".repeat(100)])))
    const reader = new zip.ZipReader(new zip.BlobReader(await writer.close()))
    const entries = await reader.getEntries()
    expect(entries.map((entry: { filename: string }) => entry.filename)).toEqual(["desktop.log"])
    expect(entries[0].compressionMethod).toBe(8)
    expect(await entries[0].getData(new zip.TextWriter())).toBe("diagnostic log\n".repeat(100))
    await reader.close()
    await zip.terminateWorkers()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
