#!/usr/bin/env node

const childProcess = require("child_process")
const fs = require("fs")
const path = require("path")
const os = require("os")

const forwardedSignals =
  process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGHUP"] : ["SIGINT", "SIGTERM", "SIGHUP", "SIGUSR1"]

const cliName = process.env.OPENTROPE_CLI_NAME || path.basename(__filename).replace(/\.cjs$/, "")
const env = { ...process.env, OPENTROPE_CLI_NAME: cliName }

function spawnAndForward(target, args) {
  const child = childProcess.spawn(target, args, { stdio: "inherit", env })
  child.on("error", (error) => {
    console.error(error.message)
    process.exit(1)
  })
  const forwarders = {}
  for (const signal of forwardedSignals) {
    forwarders[signal] = () => {
      try {
        child.kill(signal)
      } catch {}
    }
    process.on(signal, forwarders[signal])
  }
  child.on("exit", (code, signal) => {
    for (const forwardedSignal of forwardedSignals) process.removeListener(forwardedSignal, forwarders[forwardedSignal])
    if (signal) return process.kill(process.pid, signal)
    process.exit(typeof code === "number" ? code : 0)
  })
}

const scriptDir = path.dirname(fs.realpathSync(__filename))
const envBin = process.env.OPENTROPE_BIN_PATH

function resolvePlatformPackages() {
  const platform = { darwin: "darwin", linux: "linux", win32: "windows" }[os.platform()] || os.platform()
  const arch = { x64: "x64", arm64: "arm64", arm: "arm" }[os.arch()] || os.arch()
  const binaryName = platform === "windows" ? "opentrope.exe" : "opentrope"
  const pkgBases = [`@opentrope/cli-${platform}-${arch}`]
  if (platform === "windows" && arch === "arm64") {
    pkgBases.push("@opentrope/cli-windows-x64")
  }
  return { platform, arch, binaryName, pkgBases }
}

function findInstalledBinary(pkgBases, binaryName) {
  for (const pkg of pkgBases) {
    try {
      const pkgJsonPath = require.resolve(`${pkg}/package.json`)
      const candidate = path.join(path.dirname(pkgJsonPath), "bin", binaryName)
      if (fs.existsSync(candidate)) return candidate
    } catch {}
  }

  let current = scriptDir
  for (;;) {
    const modules = path.join(current, "node_modules")
    if (fs.existsSync(modules)) {
      for (const pkg of pkgBases) {
        const candidate = path.join(modules, pkg, "bin", binaryName)
        if (fs.existsSync(candidate)) return candidate
      }
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }

  return undefined
}

function resolveSolidBunPreload(cliRoot) {
  try {
    const resolved = require.resolve("@opentui/solid/preload", { paths: [cliRoot] })
    // Node resolves the "node" export condition (preload.node.js), whereas Bun needs sibling preload.js
    const bunPreload = path.join(path.dirname(resolved), "preload.js")
    if (fs.existsSync(bunPreload)) return bunPreload
    return resolved
  } catch {}
  const legacyTs = path.join(cliRoot, "node_modules", "@opentui", "solid", "scripts", "preload.ts")
  if (fs.existsSync(legacyTs)) return legacyTs
  return undefined
}

if (envBin && fs.existsSync(envBin)) {
  spawnAndForward(envBin, process.argv.slice(2))
} else {
  const { platform, arch, binaryName, pkgBases } = resolvePlatformPackages()
  const found = findInstalledBinary(pkgBases, binaryName)

  if (found) {
    spawnAndForward(found, process.argv.slice(2))
  } else {
    // Workspace / source execution fallback via Bun (preserves caller cwd via Solid preload when available)
    const cliRoot = path.resolve(scriptDir, "..")
    const srcEntry = path.join(cliRoot, "src", "index.ts")
    const preloadPath = resolveSolidBunPreload(cliRoot)
    if (fs.existsSync(srcEntry)) {
      const bunBin = process.env.BUN_BIN || "bun"
      const bunArgs = preloadPath
        ? ["--preload", preloadPath, srcEntry, ...process.argv.slice(2)]
        : ["run", "--cwd", cliRoot, "src/index.ts", ...process.argv.slice(2)]
      spawnAndForward(bunBin, bunArgs)
    } else {
      console.error(
        `Could not locate the ${cliName} native binary (${pkgBases.join(" or ")} for ${platform}-${arch}). ` +
          `Reinstall opentrope with optionalDependencies enabled or set OPENTROPE_BIN_PATH.`,
      )
      process.exit(1)
    }
  }
}
