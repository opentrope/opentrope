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
export const NPM_REGISTRY_URL = "https://registry.npmjs.org"
// npm trusted publishing (OIDC token exchange) requires npm CLI >= 11.5.1
export const MIN_OIDC_NPM_VERSION = "11.5.1"

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/

export function parseReleaseVersion(version: string): { prerelease: string[] } {
  const match = SEMVER_RE.exec(version)
  if (!match) {
    throw new Error(`Invalid release version "${version}" (expected semver such as 0.1.0-alpha.0)`)
  }
  return { prerelease: match[4] ? match[4].split(".") : [] }
}

/**
 * Derive the npm dist-tag from a version: `0.1.0-alpha.0` -> `alpha`, `1.0.0-rc.2` -> `rc`,
 * numeric-only prereleases (`1.0.0-0`) -> `next`, stable versions -> `latest`.
 */
export function deriveDistTag(version: string): string {
  const { prerelease } = parseReleaseVersion(version)
  if (prerelease.length === 0) return "latest"
  const head = prerelease[0]!
  return /^[a-z][a-z0-9-]*$/i.test(head) ? head.toLowerCase() : "next"
}

/**
 * Dist-tags must not look like versions (npm rejects those). Prereleases never land on `latest` unless the
 * caller explicitly opts in with `allowLatestPrerelease` (release.yml's `dist_tag=latest` dispatch input on a tag).
 */
export function assertDistTagForVersion(
  version: string,
  tag: string,
  options: { allowLatestPrerelease?: boolean } = {},
): void {
  const { prerelease } = parseReleaseVersion(version)
  if (!/^[a-z][a-z0-9._-]*$/i.test(tag) || SEMVER_RE.test(tag.replace(/^v/, ""))) {
    throw new Error(`Invalid npm dist-tag "${tag}"`)
  }
  if (prerelease.length > 0 && tag === "latest" && !options.allowLatestPrerelease) {
    throw new Error(
      `Refusing to publish prerelease ${version} with dist-tag "latest" (use "${deriveDistTag(version)}" instead, ` +
        `or pass --allow-latest-prerelease explicitly)`,
    )
  }
}

export function assertGitTagMatchesVersion(gitTag: string, version: string): void {
  const expected = `v${version}`
  if (gitTag !== expected) {
    throw new Error(`Git tag "${gitTag}" does not match manifest version ${version} (expected "${expected}")`)
  }
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! - pb[i]!
  }
  return 0
}

async function runNpm(args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["npm", ...args], {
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
  return { exitCode, stdout, stderr }
}

/**
 * Trusted publishing guard: must run inside GitHub Actions with an OIDC token endpoint
 * (`permissions: id-token: write`), npm >= 11.5.1, the public registry, and NO long-lived
 * npm token in the environment. Under --execute every violation is fatal; dry-runs only warn
 * so the flow can be rehearsed locally.
 */
export async function checkOidcPublishingEnvironment(options: { execute: boolean }): Promise<string[]> {
  const problems: string[] = []
  if (process.env.GITHUB_ACTIONS !== "true") {
    problems.push("not running inside GitHub Actions (GITHUB_ACTIONS != true)")
  }
  if (!process.env.ACTIONS_ID_TOKEN_REQUEST_URL || !process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    problems.push("GitHub OIDC token endpoint unavailable (job needs `permissions: id-token: write`)")
  }
  const tokenVars = Object.keys(process.env).filter(
    (key) =>
      (key === "NODE_AUTH_TOKEN" || key === "NPM_TOKEN" || /^npm_config_.*_?auth(token)?$/i.test(key)) &&
      Boolean(process.env[key]),
  )
  if (tokenVars.length > 0) {
    problems.push(`long-lived npm credentials present in env (${tokenVars.join(", ")}); trusted publishing must use OIDC only`)
  }

  const npmVersion = await runNpm(["--version"])
  const version = npmVersion.stdout.trim()
  if (npmVersion.exitCode !== 0 || compareVersions(version, MIN_OIDC_NPM_VERSION) < 0) {
    problems.push(`npm ${version || "(unknown)"} is too old for trusted publishing (need >= ${MIN_OIDC_NPM_VERSION})`)
  }
  const registry = (await runNpm(["config", "get", "registry"])).stdout.trim().replace(/\/+$/, "")
  if (registry !== NPM_REGISTRY_URL) {
    problems.push(`npm registry is "${registry}", expected "${NPM_REGISTRY_URL}"`)
  }

  if (problems.length > 0 && options.execute) {
    throw new Error(`OIDC trusted publishing preflight failed:\n  - ${problems.join("\n  - ")}`)
  }
  return problems
}

export const DEFAULT_VERIFY_TIMEOUT_MS = 600_000
export const DEFAULT_VERIFY_BASE_DELAY_MS = 2_000
export const DEFAULT_VERIFY_MAX_DELAY_MS = 15_000

let cacheBustSequence = 0

function nextCacheBuster(now: () => number): string {
  cacheBustSequence += 1
  return `${now()}-${cacheBustSequence}`
}

function appendCacheBuster(url: string, cacheBuster: string): string {
  const separator = url.includes("?") ? "&" : "?"
  return `${url}${separator}_=${encodeURIComponent(cacheBuster)}`
}

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return undefined
  }
}

export interface IsVersionPublishedOptions {
  readonly registryUrl?: string
  readonly fetchImpl?: typeof globalThis.fetch
  readonly now?: () => number
}

/**
 * True when name@version already exists on the registry (lets a failed release be re-run safely).
 * Queries direct version and dist-tags endpoints with a unique cache-busting parameter instead of
 * `npm view`, so we never populate Cloudflare's 300-second packument cache before publish.
 */
export async function isVersionPublished(
  name: string,
  version: string,
  options: IsVersionPublishedOptions = {},
): Promise<boolean> {
  const registryUrl = (options.registryUrl ?? NPM_REGISTRY_URL).replace(/\/+$/, "")
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const now = options.now ?? Date.now
  const cacheBuster = nextCacheBuster(now)
  const headers = { Accept: "application/json", "Cache-Control": "no-cache" }

  const directUrl = appendCacheBuster(`${registryUrl}/${name}/${encodeURIComponent(version)}`, cacheBuster)
  const directRes = await fetchImpl(directUrl, { headers })
  if (directRes.ok) {
    const body = (await readJsonSafe(directRes)) as { readonly version?: unknown } | undefined
    if (body === undefined || body.version === version) return true
  }
  if (!directRes.ok && directRes.status !== 404 && directRes.status !== 405) {
    throw new Error(`Registry check for ${name}@${version} failed (HTTP ${directRes.status})`)
  }

  const distTagsUrl = appendCacheBuster(`${registryUrl}/-/package/${name}/dist-tags`, cacheBuster)
  const distTagsRes = await fetchImpl(distTagsUrl, { headers })
  if (distTagsRes.ok) {
    const tags = (await readJsonSafe(distTagsRes)) as Record<string, unknown> | undefined
    if (tags && Object.values(tags).includes(version)) return true
    return false
  }
  if (distTagsRes.status === 404 || distTagsRes.status === 405) return false
  throw new Error(`Registry dist-tags check for ${name}@${version} failed (HTTP ${distTagsRes.status})`)
}

export interface VerifyPublishedPackagesOptions {
  readonly registryUrl?: string
  readonly timeoutMs?: number
  readonly maxAttempts?: number
  readonly baseDelayMs?: number
  readonly maxDelayMs?: number
  readonly fetchImpl?: typeof globalThis.fetch
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

export interface VerifyPublishedPackagesResult {
  readonly verified: readonly string[]
}

function defaultVerifySleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function checkRegistryPackageVersion(
  name: string,
  version: string,
  registryUrl: string,
  fetchImpl: typeof globalThis.fetch,
  cacheBuster: string,
): Promise<{ readonly ok: boolean; readonly detail: string }> {
  const base = registryUrl.replace(/\/+$/, "")
  const headers = { Accept: "application/json", "Cache-Control": "no-cache" }

  const directUrl = appendCacheBuster(`${base}/${name}/${encodeURIComponent(version)}`, cacheBuster)
  const directRes = await fetchImpl(directUrl, { headers })
  if (directRes.ok) {
    const body = (await readJsonSafe(directRes)) as { readonly version?: unknown } | undefined
    if (body === undefined || body.version === version) {
      return { ok: true, detail: `HTTP ${directRes.status}` }
    }
  }

  // Query npm's uncached dist-tags endpoint with a cache-busting query; accepts version appearing on any dist-tag.
  const distTagsUrl = appendCacheBuster(`${base}/-/package/${name}/dist-tags`, cacheBuster)
  const distTagsRes = await fetchImpl(distTagsUrl, { headers })
  if (distTagsRes.ok) {
    const tags = (await readJsonSafe(distTagsRes)) as Record<string, unknown> | undefined
    if (tags) {
      const matched = Object.entries(tags).find((entry) => entry[1] === version)
      if (matched) {
        return { ok: true, detail: `dist-tags HTTP ${distTagsRes.status} (${matched[0]}=${version})` }
      }
    }
  }

  // Fallback for registries/proxies that serve scoped packages only via the packument endpoint (cache-busted).
  if (name.startsWith("@") && (directRes.status === 404 || directRes.status === 405)) {
    const packumentUrl = appendCacheBuster(`${base}/${encodeURIComponent(name)}`, cacheBuster)
    const packRes = await fetchImpl(packumentUrl, {
      headers: {
        Accept: "application/vnd.npm.install-v1+json, application/json",
        "Cache-Control": "no-cache",
      },
    })
    if (packRes.ok) {
      const data = (await readJsonSafe(packRes)) as { readonly versions?: Record<string, unknown> } | undefined
      if (data?.versions && Object.hasOwn(data.versions, version)) {
        return { ok: true, detail: `packument HTTP ${packRes.status}` }
      }
    }
    return {
      ok: false,
      detail: `HTTP ${directRes.status} / dist-tags HTTP ${distTagsRes.status} / packument HTTP ${packRes.status}`,
    }
  }

  return { ok: false, detail: `HTTP ${directRes.status} / dist-tags HTTP ${distTagsRes.status}` }
}

/**
 * Post-publish verification loop: polls EVERY published package concurrently within a shared
 * wait window (~10 minutes by default, covering npm's async indexing on multi-hundred-file packages
 * and Cloudflare CDN cache propagation) using cache-busted direct version and dist-tags queries,
 * and aborts if any package fails to materialize.
 */
export async function verifyPublishedPackages(
  packages: ReadonlyArray<{ readonly name: string; readonly version: string }>,
  options: VerifyPublishedPackagesOptions = {},
): Promise<VerifyPublishedPackagesResult> {
  const registryUrl = options.registryUrl ?? NPM_REGISTRY_URL
  const timeoutMs = Math.max(0, options.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS)
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_VERIFY_BASE_DELAY_MS)
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_VERIFY_MAX_DELAY_MS)
  const maxAttempts =
    options.maxAttempts !== undefined ? Math.max(1, options.maxAttempts) : maxDelayMs === 0 ? 1 : undefined
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const sleep = options.sleep ?? defaultVerifySleep
  const now = options.now ?? Date.now
  const startedAt = now()

  console.log(
    `\nPost-publish npm registry verification (${packages.length} packages concurrently, window=${Math.round(timeoutMs / 1000)}s, registry=${registryUrl}):`,
  )

  const results = await Promise.all(
    packages.map(async (pkg) => {
      const spec = `${pkg.name}@${pkg.version}`
      let attempt = 0
      let sleptMs = 0
      let lastDetail = "not checked"

      while (true) {
        attempt += 1
        try {
          const res = await checkRegistryPackageVersion(
            pkg.name,
            pkg.version,
            registryUrl,
            fetchImpl,
            nextCacheBuster(now),
          )
          if (res.ok) {
            const elapsedSec = Math.round(Math.max(now() - startedAt, sleptMs) / 1000)
            console.log(`  [VERIFY] PASS ${spec} (attempt ${attempt}, ${elapsedSec}s, ${res.detail})`)
            return { ok: true as const, spec }
          }
          lastDetail = res.detail
        } catch (error) {
          lastDetail = error instanceof Error ? error.message : String(error)
        }

        if (maxAttempts !== undefined && attempt >= maxAttempts) break
        const elapsedMs = Math.max(now() - startedAt, sleptMs)
        const remainingMs = timeoutMs - elapsedMs
        if (remainingMs <= 0) break

        const delayMs = Math.min(Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)), remainingMs)
        console.log(
          `  [VERIFY] WAIT ${spec} (attempt ${attempt} failed: ${lastDetail}; retrying in ${delayMs}ms, ${Math.ceil(remainingMs / 1000)}s left)`,
        )
        await sleep(delayMs)
        sleptMs += delayMs
      }

      console.error(`  [VERIFY] FAIL ${spec} after ${attempt} attempt(s) (${lastDetail})`)
      return { ok: false as const, spec, detail: lastDetail }
    }),
  )

  const verified = results.filter((item) => item.ok).map((item) => item.spec)
  const failures = results.filter((item) => !item.ok).map((item) => `${item.spec} (${item.detail})`)

  if (failures.length > 0) {
    throw new Error(
      `Post-publish npm verification failed for ${failures.length}/${packages.length} package(s):\n  - ${failures.join("\n  - ")}`,
    )
  }

  return { verified }
}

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
  options: { tag: string; execute: boolean; otp?: string; provenance?: boolean; skipPublished?: boolean },
): Promise<void> {
  const publishArgs = ["publish"]
  if (options.provenance) {
    publishArgs.push("--provenance")
  }
  publishArgs.push("--access", "public", "--tag", options.tag)
  if (options.otp) {
    publishArgs.push("--otp", options.otp)
  }

  if (options.skipPublished && (await isVersionPublished(record.name, record.version))) {
    console.log(`  [SKIP] ${record.name}@${record.version} is already on the registry`)
    return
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

  if (options.execute) {
    await verifyPublishedPackages([{ name: record.name, version: record.version }])
  } else {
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
  oidc: boolean
  provenance: boolean
  expectGitTag?: string
  requireBinaries: boolean
  allowLatestPrerelease: boolean
}): Promise<void> {
  console.log(
    `\n=== OpenTrope Alpha Matrix Release [${options.execute ? "EXECUTE" : "DRY-RUN"}] v${options.version} (tag=${options.tag}) ===`,
  )
  assertDistTagForVersion(options.version, options.tag, { allowLatestPrerelease: options.allowLatestPrerelease })
  if (options.expectGitTag !== undefined) {
    assertGitTagMatchesVersion(options.expectGitTag, options.version)
    console.log(`Git tag check: PASS — ${options.expectGitTag} matches manifest version ${options.version}`)
  } else if (options.oidc && options.execute) {
    throw new Error("--oidc --execute requires --expect-git-tag v<version> (publish only from a release tag)")
  }
  if (options.allowLatestPrerelease && parseReleaseVersion(options.version).prerelease.length > 0) {
    if (options.tag !== "latest") {
      throw new Error("--allow-latest-prerelease only makes sense together with --tag latest")
    }
    if (options.execute && options.expectGitTag === undefined) {
      throw new Error("--allow-latest-prerelease --execute requires --expect-git-tag v<version>")
    }
    console.log(`Dist-tag override: prerelease ${options.version} will be published as "latest" (explicit opt-in)`)
  }

  if (options.oidc) {
    // Trusted publishing: no npm login exists, so `npm whoami` is meaningless; the npm-side
    // Trusted Publisher config (repo + workflow + environment) is the identity check instead.
    const problems = await checkOidcPublishingEnvironment({ execute: options.execute })
    for (const problem of problems) console.log(`OIDC preflight: WARN — ${problem}`)
    if (problems.length === 0) console.log("OIDC preflight: PASS — GitHub Actions OIDC trusted publishing, no npm tokens")
  } else {
    const auth = await checkNpmAccountSafety({ allowUsers: options.allowUsers, execute: options.execute })
    console.log(`Auth check: ${auth.loggedIn ? "PASS" : "WARN"} — ${auth.reason}`)
  }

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

    if (options.requireBinaries && stubPlatforms.length > 0) {
      throw new Error(
        `--require-binaries: missing compiled native binaries for ${stubPlatforms.join(", ")}. ` +
          `Stage with --binaries-dir <dir> containing all ${PLATFORM_TARGETS.length} platform builds.`,
      )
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
      await publishPackage(record, {
        tag: options.tag,
        execute: options.execute,
        otp: options.oidc ? undefined : options.otp,
        provenance: options.provenance,
        skipPublished: options.oidc,
      })
    }

    if (options.execute) {
      await verifyPublishedPackages(
        publishQueue.map((record) => ({ name: record.name, version: record.version })),
      )
    }

    if (stubPlatforms.length > 0 && !options.execute) {
      console.log(
        `\nNote: ${stubPlatforms.length} platform subpackage(s) currently contain dry-run stubs (${stubPlatforms.join(", ")}).`,
      )
      console.log("      Compile all targets (or pass --binaries-dir <dir>) before running with --execute.")
    }

    if (!options.execute) {
      console.log(
        options.oidc
          ? "\nDry-run complete (zero packages published). Re-run the release workflow with dry_run=false to publish."
          : "\nDry-run complete (zero packages published). Pass --execute only after final approval and npm login.",
      )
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
  --tag <dist-tag>           npm dist-tag (default: derived from version, e.g. 0.1.0-alpha.0 -> alpha,
                             stable -> latest; prereleases are refused on latest unless
                             --allow-latest-prerelease is also passed)
  --allow-latest-prerelease  Explicitly allow --tag latest for a prerelease version (--alpha only;
                             with --execute it also requires --expect-git-tag)
  --oidc                     GitHub Actions trusted publishing: skip npm whoami allowlist, require OIDC
                             token endpoint + npm >= ${MIN_OIDC_NPM_VERSION}, forbid npm tokens, imply --provenance,
                             skip versions already on the registry (safe re-runs)
  --provenance               Pass --provenance to npm publish
  --expect-git-tag <tag>     Fail unless <tag> equals v<version> (required with --oidc --execute)
  --require-binaries         Fail (even in dry-run) unless all platform binaries are compiled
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
      tag: { type: "string" },
      oidc: { type: "boolean", default: false },
      provenance: { type: "boolean", default: false },
      "expect-git-tag": { type: "string" },
      "require-binaries": { type: "boolean", default: false },
      "staging-dir": { type: "string", default: DEFAULT_STAGING_DIR },
      repack: { type: "boolean", default: false },
      "compile-current": { type: "boolean", default: false },
      "binaries-dir": { type: "string" },
      "allow-partial-platforms": { type: "boolean", default: false },
      "allow-latest-prerelease": { type: "boolean", default: false },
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
    const placeholderVersion = values.version ?? DEFAULT_PLACEHOLDER_VERSION
    const placeholderTag = values.tag ?? deriveDistTag(placeholderVersion)
    assertDistTagForVersion(placeholderVersion, placeholderTag)
    await runPlaceholderRelease({
      version: placeholderVersion,
      tag: placeholderTag,
      execute,
      allowUsers,
      otp: values.otp,
    })
  } else {
    const rootPkg = (await Bun.file(path.join(REPO_ROOT, "package.json")).json()) as { version: string }
    const alphaVersion = values.version ?? rootPkg.version
    await runAlphaRelease({
      version: alphaVersion,
      tag: values.tag ?? deriveDistTag(alphaVersion),
      stagingDir: path.resolve(values["staging-dir"]),
      execute,
      repack: values.repack,
      compileCurrent: values["compile-current"],
      binariesDir: values["binaries-dir"] ? path.resolve(values["binaries-dir"]) : undefined,
      allowPartialPlatforms: values["allow-partial-platforms"],
      allowUsers,
      otp: values.otp,
      oidc: values.oidc,
      provenance: values.provenance || values.oidc,
      expectGitTag: values["expect-git-tag"],
      requireBinaries: values["require-binaries"],
      allowLatestPrerelease: values["allow-latest-prerelease"],
    })
  }
}
