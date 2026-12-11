#!/usr/bin/env bun

import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"
import {
  BUGS_URL,
  DEFAULT_STAGING_DIR,
  HOMEPAGE_URL,
  isNativeBinary,
  type PackManifest,
  PLATFORM_TARGETS,
  REPO_ROOT,
  REPOSITORY_URL,
  REQUIRED_LICENSE,
  runNpmPackDryRun,
  stageAllPackages,
  type StagedPackageRecord,
  validateStagedPackage,
} from "./opentrope-pack"

const DEFAULT_PLACEHOLDER_VERSION = "0.0.1-alpha.1"
const PLACEHOLDER_STAGING_DIR = path.join(REPO_ROOT, "dist", "npm-placeholder")
const DEFAULT_ALLOWED_NPM_USERS = ["opentrope", "boexoel"]

export interface NpmAuthCheckResult {
  loggedIn: boolean
  username: string | null
  allowed: boolean
  reason: string
}

function parseUserList(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

export async function checkNpmAccountSafety(options: {
  allowUsers?: string[]
  execute: boolean
}): Promise<NpmAuthCheckResult> {
  const allowedSet = new Set<string>([
    ...DEFAULT_ALLOWED_NPM_USERS.map((u) => u.toLowerCase()),
    ...parseUserList(process.env.OPENTROPE_NPM_ALLOWED_USERS),
    ...(options.allowUsers ?? []).map((u) => u.trim().toLowerCase()).filter(Boolean),
  ])
  const blockedSet = new Set<string>(parseUserList(process.env.OPENTROPE_NPM_BLOCKED_USERS))

  const proc = Bun.spawn(["npm", "whoami"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      npm_config_loglevel: "error",
      npm_config_update_notifier: "false",
    },
    stdout: "pipe",
    stderr: "pipe",
  })

  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])

  if (exitCode !== 0) {
    const reason =
      "npm whoami failed (not logged in). Run `npm login` with the dedicated OpenTrope npm account before using --execute."
    if (options.execute) {
      throw new Error(`${reason}\n${stderr.trim()}`)
    }
    return { loggedIn: false, username: null, allowed: false, reason }
  }

  const username = stdout.trim()
  const normalized = username.toLowerCase()

  if (!normalized) {
    throw new Error("npm whoami returned an empty username")
  }
  if (blockedSet.has(normalized)) {
    throw new Error(
      `Refusing to release under blocked npm handle "${username}". Run \`npm logout && npm login\` with the official OpenTrope npm account.`,
    )
  }
  if (!allowedSet.has(normalized)) {
    throw new Error(
      `Refusing to release under non-allowlisted npm handle "${username}" (could be a personal legacy account). ` +
        `Allowed handles: [${[...allowedSet].join(", ")}]. ` +
        `Run \`npm logout && npm login\` with the dedicated OpenTrope account, or pass --allow-user <handle>.`,
    )
  }

  return {
    loggedIn: true,
    username,
    allowed: true,
    reason: `Authenticated as allowlisted OpenTrope release account "${username}"`,
  }
}

async function stagePlaceholderPackage(version: string): Promise<StagedPackageRecord> {
  const stageDir = path.join(PLACEHOLDER_STAGING_DIR, "opentrope")
  await rm(PLACEHOLDER_STAGING_DIR, { recursive: true, force: true })
  await mkdir(stageDir, { recursive: true })

  const licenseText = await readFile(path.join(REPO_ROOT, "LICENSE"), "utf8")
  const noticeText = await readFile(path.join(REPO_ROOT, "NOTICE"), "utf8")

  const readme = `# OpenTrope

Open-source AI writing & interactive roleplay agent.

- Website: ${HOMEPAGE_URL}
- Repository: https://github.com/opentrope/opentrope
- License: ${REQUIRED_LICENSE}

This \`${version}\` release is an initial package name reservation pre-release. Full alpha builds (\`0.1.0-alpha.0+\`) follow shortly.
`

  const manifest = {
    name: "opentrope",
    version,
    description: "OpenTrope — Open-source AI writing & interactive roleplay agent (pre-release reservation)",
    license: REQUIRED_LICENSE,
    homepage: HOMEPAGE_URL,
    repository: {
      type: "git",
      url: REPOSITORY_URL,
    },
    bugs: {
      url: BUGS_URL,
    },
    files: ["LICENSE", "NOTICE", "README.md"],
    publishConfig: {
      access: "public",
    },
  }

  await writeFile(path.join(stageDir, "package.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8")
  await writeFile(path.join(stageDir, "LICENSE"), licenseText, "utf8")
  await writeFile(path.join(stageDir, "NOTICE"), noticeText, "utf8")
  await writeFile(path.join(stageDir, "README.md"), readme, "utf8")

  const record: StagedPackageRecord = {
    name: "opentrope",
    version,
    kind: "library", // minimal reservation package without CLI binaries
    dir: stageDir,
    relativeDir: "opentrope",
    binaryKind: "n/a",
    publishOrder: 1,
  }

  await validateStagedPackage(record, version)

  const npmCacheDir = path.join(os.tmpdir(), `opentrope-placeholder-cache-${process.pid}`)
  try {
    record.dryRunPack = await runNpmPackDryRun(record, { npmCacheDir })
  } finally {
    await rm(npmCacheDir, { recursive: true, force: true })
  }

  return record
}

async function publishPackage(
  record: StagedPackageRecord,
  options: { tag: string; execute: boolean; otp?: string },
): Promise<void> {
  const publishArgs = ["publish", "--access", "public", "--tag", options.tag]
  if (options.otp) {
    publishArgs.push("--otp", options.otp)
  }

  if (!options.execute) {
    console.log(`  [DRY-RUN] (${record.name}@${record.version}) would run in ${record.dir}:`)
    console.log(`            npm ${publishArgs.join(" ")}`)
    return
  }

  console.log(`  [PUBLISH] ${record.name}@${record.version} (tag=${options.tag})...`)
  const proc = Bun.spawn(["npm", ...publishArgs], {
    cwd: record.dir,
    env: {
      ...process.env,
      npm_config_update_notifier: "false",
    },
    stdout: "inherit",
    stderr: "inherit",
  })
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    throw new Error(`npm publish failed for ${record.name}@${record.version} (exit code ${exitCode})`)
  }
}

async function runPlaceholderRelease(options: {
  version: string
  tag: string
  execute: boolean
  allowUsers: string[]
  otp?: string
}): Promise<void> {
  console.log(
    `\n=== OpenTrope Placeholder Reservation Release [${options.execute ? "EXECUTE" : "DRY-RUN"}] ===`,
  )
  const auth = await checkNpmAccountSafety({ allowUsers: options.allowUsers, execute: options.execute })
  console.log(`Auth check: ${auth.loggedIn ? "PASS" : "WARN"} — ${auth.reason}`)

  const record = await stagePlaceholderPackage(options.version)
  console.log(
    `Staged ${record.name}@${record.version} -> ${record.dryRunPack?.filename} (${record.dryRunPack?.entryCount} files, ${record.dryRunPack?.size} B)\n`,
  )

  await publishPackage(record, { tag: options.tag, execute: options.execute, otp: options.otp })

  if (!options.execute) {
    console.log("\nDry-run complete. Re-run with --placeholder --execute after `npm login` to publish.")
  }
}

async function loadOrStageAlphaManifest(options: {
  version: string
  stagingDir: string
  repack: boolean
  compileCurrent: boolean
  binariesDir?: string
}): Promise<PackManifest> {
  const manifestPath = path.join(options.stagingDir, "pack-manifest.json")
  if (!options.repack && !options.compileCurrent && !options.binariesDir) {
    try {
      const existing = JSON.parse(await readFile(manifestPath, "utf8")) as PackManifest
      if (existing.version === options.version && existing.packages.length > 0) {
        return existing
      }
    } catch {
      // Fall through to stage fresh packages
    }
  }

  return await stageAllPackages({
    version: options.version,
    outDir: options.stagingDir,
    dryRun: true,
    compileCurrent: options.compileCurrent,
    binariesDir: options.binariesDir,
  })
}

async function runAlphaRelease(options: {
  version: string
  tag: string
  stagingDir: string
  execute: boolean
  repack: boolean
  compileCurrent: boolean
  binariesDir?: string
  allowPartialPlatforms: boolean
  allowUsers: string[]
  otp?: string
}): Promise<void> {
  console.log(
    `\n=== OpenTrope Alpha Matrix Release [${options.execute ? "EXECUTE" : "DRY-RUN"}] v${options.version} ===`,
  )
  const auth = await checkNpmAccountSafety({ allowUsers: options.allowUsers, execute: options.execute })
  console.log(`Auth check: ${auth.loggedIn ? "PASS" : "WARN"} — ${auth.reason}`)

  const manifest = await loadOrStageAlphaManifest({
    version: options.version,
    stagingDir: options.stagingDir,
    repack: options.repack,
    compileCurrent: options.compileCurrent,
    binariesDir: options.binariesDir,
  })

  const ordered = [...manifest.packages].sort((a, b) => a.publishOrder - b.publishOrder)
  const npmCacheDir = path.join(os.tmpdir(), `opentrope-release-cache-${process.pid}`)

  try {
    const stubPlatforms: string[] = []
    const publishQueue: StagedPackageRecord[] = []

    for (const record of ordered) {
      await validateStagedPackage(record, options.version)
      const dryRunPack = await runNpmPackDryRun(record, { npmCacheDir })
      record.dryRunPack = dryRunPack

      if (record.kind === "platform-binary") {
        const target = PLATFORM_TARGETS.find((t) => `@opentrope/cli-${t.id}` === record.name)
        if (!target || !record.binaryPath) {
          throw new Error(`Invalid platform binary record for ${record.name}`)
        }
        const absBin = path.join(record.dir, record.binaryPath)
        const nativeOk = await isNativeBinary(absBin, target.os)
        if (record.binaryKind !== "compiled" || !nativeOk) {
          stubPlatforms.push(record.name)
          if (options.execute && !options.allowPartialPlatforms) {
            continue
          }
          if (options.execute && options.allowPartialPlatforms) {
            console.log(`  [SKIP] ${record.name} (stub binary skipped under --allow-partial-platforms)`)
            continue
          }
        }
      }

      publishQueue.push(record)
    }

    if (options.execute && stubPlatforms.length > 0 && !options.allowPartialPlatforms) {
      throw new Error(
        `Refusing to publish uncompiled stub binaries: ${stubPlatforms.join(", ")}. ` +
          `Supply compiled binaries via --binaries-dir <dir> (CI matrix) or pass --allow-partial-platforms to skip uncompiled targets.`,
      )
    }

    console.log(`\nPublish order (${publishQueue.length} packages, tag=${options.tag}):`)
    for (const record of publishQueue) {
      const binNote = record.kind === "platform-binary" ? ` [binary:${record.binaryKind}]` : ""
      console.log(
        `  [${String(record.publishOrder).padStart(2, "0")}] ${record.name}@${record.version}${binNote} (${record.dryRunPack?.entryCount ?? 0} files)`,
      )
      await publishPackage(record, { tag: options.tag, execute: options.execute, otp: options.otp })
    }

    if (stubPlatforms.length > 0 && !options.execute) {
      console.log(
        `\nNote: ${stubPlatforms.length} platform subpackage(s) currently contain dry-run stubs (${stubPlatforms.join(", ")}).`,
      )
      console.log("      Compile all targets (or pass --binaries-dir <dir>) before running with --execute.")
    }

    if (!options.execute) {
      console.log("\nDry-run complete (zero packages published). Pass --execute only after final approval and npm login.")
    }
  } finally {
    await rm(npmCacheDir, { recursive: true, force: true })
  }
}

function printUsage(): void {
  console.log(`Usage: bun run script/opentrope-release.ts <--placeholder | --alpha> [options]

Safe OpenTrope npm release helper. Defaults to --dry-run (never executes
\`npm publish\` unless --execute is explicitly passed and npm whoami passes
the OpenTrope account allowlist check).

Modes (choose one):
  --placeholder              Stage & verify minimal opentrope@0.0.1-alpha.1 name reservation
  --alpha                    Stage & verify full 0.1.0-alpha.0 10-package publish matrix

Options:
  --dry-run                  Dry-run mode (DEFAULT: validates via npm pack --dry-run, no publish)
  --execute                  Actually run \`npm publish --access public\` (requires allowlisted npm login)
  --version <semver>         Override version (default: 0.0.1-alpha.1 for --placeholder, root version for --alpha)
  --tag <dist-tag>           npm dist-tag (default: alpha)
  --staging-dir <dir>        Staged npm package directory for --alpha (default: dist/npm)
  --repack                   Force re-staging via opentrope-pack.ts before release check
  --compile-current          Compile host CLI binary while staging --alpha
  --binaries-dir <dir>       Directory containing compiled platform binaries for --alpha
  --allow-partial-platforms  When using --execute, skip uncompiled platform subpackages instead of aborting
  --allow-user <handle>      Add an approved npm username to the release allowlist (repeatable)
  --otp <code>               npm 2FA one-time password for --execute
  -h, --help                 Show this help`)
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      placeholder: { type: "boolean", default: false },
      alpha: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: true },
      execute: { type: "boolean", default: false },
      version: { type: "string" },
      tag: { type: "string", default: "alpha" },
      "staging-dir": { type: "string", default: DEFAULT_STAGING_DIR },
      repack: { type: "boolean", default: false },
      "compile-current": { type: "boolean", default: false },
      "binaries-dir": { type: "string" },
      "allow-partial-platforms": { type: "boolean", default: false },
      "allow-user": { type: "string", multiple: true },
      otp: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
  })

  if (values.help || (!values.placeholder && !values.alpha)) {
    printUsage()
    process.exit(values.help ? 0 : 1)
  }

  if (values.placeholder && values.alpha) {
    console.error("Choose exactly one release mode: --placeholder or --alpha")
    process.exit(1)
  }

  const execute = Boolean(values.execute)
  const allowUsers = values["allow-user"] ?? []

  if (values.placeholder) {
    await runPlaceholderRelease({
      version: values.version ?? DEFAULT_PLACEHOLDER_VERSION,
      tag: values.tag,
      execute,
      allowUsers,
      otp: values.otp,
    })
  } else {
    const rootPkg = (await Bun.file(path.join(REPO_ROOT, "package.json")).json()) as { version: string }
    await runAlphaRelease({
      version: values.version ?? rootPkg.version,
      tag: values.tag,
      stagingDir: path.resolve(values["staging-dir"]),
      execute,
      repack: values.repack,
      compileCurrent: values["compile-current"],
      binariesDir: values["binaries-dir"] ? path.resolve(values["binaries-dir"]) : undefined,
      allowPartialPlatforms: values["allow-partial-platforms"],
      allowUsers,
      otp: values.otp,
    })
  }
}
