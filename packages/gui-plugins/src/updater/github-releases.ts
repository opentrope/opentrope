import { Option, Schema } from "effect"

export const GITHUB_RELEASES_API_URL = "https://api.github.com/repos/opentrope/opentrope/releases?per_page=5"

export const GITHUB_RELEASES_PAGE_URL = "https://github.com/opentrope/opentrope/releases"

const CHECK_TIMEOUT_MS = 10_000

const GitHubReleaseSchema = Schema.Struct({
  tag_name: Schema.String,
  html_url: Schema.optional(Schema.String),
  draft: Schema.optional(Schema.Boolean),
  prerelease: Schema.optional(Schema.Boolean),
})

const GitHubReleasesSchema = Schema.Array(GitHubReleaseSchema)

const decodeReleases = Schema.decodeUnknownOption(GitHubReleasesSchema)

export type GitHubReleaseEntry = typeof GitHubReleaseSchema.Type

export type AvailableRelease = {
  readonly version: string
  readonly url: string
}

type ParsedSemver = {
  readonly major: number
  readonly minor: number
  readonly patch: number
  readonly prerelease: readonly string[]
}

const SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+.*)?$/

export function parseSemver(value: string): ParsedSemver | undefined {
  const match = SEMVER_RE.exec(value.trim())

  if (!match) return undefined

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  }
}

export function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major - b.major

  if (a.minor !== b.minor) return a.minor - b.minor

  if (a.patch !== b.patch) return a.patch - b.patch

  const aPre = a.prerelease
  const bPre = b.prerelease

  if (aPre.length === 0 && bPre.length === 0) return 0

  if (aPre.length === 0) return 1

  if (bPre.length === 0) return -1

  const len = Math.max(aPre.length, bPre.length)

  for (let i = 0; i < len; i++) {
    const left = aPre[i]
    const right = bPre[i]

    if (left === undefined) return -1

    if (right === undefined) return 1

    if (left === right) continue

    const leftNum = /^\d+$/.test(left)
    const rightNum = /^\d+$/.test(right)

    if (leftNum && rightNum) return Number(left) - Number(right)

    if (leftNum) return -1

    if (rightNum) return 1

    return left < right ? -1 : 1
  }

  return 0
}

export function isSafeReleaseUrl(url: string): boolean {
  return url === GITHUB_RELEASES_PAGE_URL || url.startsWith(`${GITHUB_RELEASES_PAGE_URL}/`)
}

export function selectNewestRelease(
  currentVersion: string,
  releases: readonly GitHubReleaseEntry[],
): AvailableRelease | undefined {
  const current = parseSemver(currentVersion)

  if (!current) return undefined
  const includePrereleases = current.prerelease.length > 0

  let best: { parsed: ParsedSemver; release: AvailableRelease } | undefined

  for (const entry of releases) {
    if (entry.draft) continue
    const parsed = parseSemver(entry.tag_name)

    if (!parsed) continue

    const isPrerelease = Boolean(entry.prerelease) || parsed.prerelease.length > 0

    if (!includePrereleases && isPrerelease) continue

    if (compareSemver(parsed, current) <= 0) continue

    if (best && compareSemver(parsed, best.parsed) <= 0) continue

    const normalizedVersion = entry.tag_name.trim().replace(/^[vV]/, "")
    const candidateUrl = entry.html_url?.trim() ?? ""
    const url = isSafeReleaseUrl(candidateUrl) ? candidateUrl : GITHUB_RELEASES_PAGE_URL

    best = { parsed, release: { version: normalizedVersion, url } }
  }

  return best?.release
}

export type ReleaseFetcher = (url: string, init?: RequestInit) => Promise<Response>

/**
 * Lightweight, read-only GitHub Releases version check. Respects offline/network/rate-limit
 * failures silently by returning `undefined` without throwing.
 */
export async function checkLatestGitHubRelease(input: {
  readonly currentVersion: string
  readonly signal?: AbortSignal
  readonly fetcher?: ReleaseFetcher
}): Promise<AvailableRelease | undefined> {
  const fetcher = input.fetcher ?? fetch
  const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS)
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout

  const response = await fetcher(GITHUB_RELEASES_API_URL, {
    signal,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": `opentrope-desktop/${input.currentVersion}`,
    },
  }).catch(() => undefined)

  if (!response?.ok) return undefined

  const payload = await response.json().catch(() => undefined)

  if (payload === undefined) return undefined

  return Option.match(decodeReleases(payload), {
    onNone: () => undefined,
    onSome: (releases) => selectNewestRelease(input.currentVersion, releases),
  })
}
