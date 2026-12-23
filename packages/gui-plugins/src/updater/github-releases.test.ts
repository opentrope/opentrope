import { describe, expect, test } from "bun:test"
import {
  checkLatestGitHubRelease,
  compareSemver,
  GITHUB_RELEASES_PAGE_URL,
  isSafeReleaseUrl,
  parseSemver,
  selectNewestRelease,
} from "./github-releases"

describe("github releases version check", () => {
  test("compares semver including prerelease tags", () => {
    const ordered = ["0.1.0-alpha.4", "0.1.0-beta.1", "0.1.0-beta.2", "0.1.0-beta.10", "0.1.0", "0.2.0"]

    for (let i = 0; i < ordered.length - 1; i++) {
      const left = parseSemver(ordered[i]!)
      const right = parseSemver(ordered[i + 1]!)
      expect(left).toBeDefined()
      expect(right).toBeDefined()
      expect(compareSemver(left!, right!)).toBeLessThan(0)
      expect(compareSemver(right!, left!)).toBeGreaterThan(0)
    }
  })

  test("finds a newer prerelease when running a prerelease build and skips drafts", () => {
    const found = selectNewestRelease("0.1.0-beta.1", [
      { tag_name: "v0.1.0-beta.3", draft: true, prerelease: true, html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0-beta.3` },
      { tag_name: "v0.1.0-beta.2", draft: false, prerelease: true, html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0-beta.2` },
      { tag_name: "v0.1.0-beta.1", draft: false, prerelease: true, html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0-beta.1` },
    ])

    expect(found).toEqual({
      version: "0.1.0-beta.2",
      url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0-beta.2`,
    })
  })

  test("ignores prereleases when running a stable build and falls back to safe releases page URL", () => {
    expect(
      selectNewestRelease("0.1.0", [
        { tag_name: "v0.2.0-beta.1", draft: false, prerelease: true, html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0-beta.1` },
      ]),
    ).toBeUndefined()

    expect(
      selectNewestRelease("0.1.0", [
        { tag_name: "v0.2.0", draft: false, prerelease: false, html_url: "https://evil.example/download" },
      ]),
    ).toEqual({
      version: "0.2.0",
      url: GITHUB_RELEASES_PAGE_URL,
    })
  })

  test("validates release URLs strictly against opentrope/opentrope", () => {
    expect(isSafeReleaseUrl(GITHUB_RELEASES_PAGE_URL)).toBe(true)
    expect(isSafeReleaseUrl(`${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0-beta.1`)).toBe(true)
    expect(isSafeReleaseUrl("https://opencode.ai/update")).toBe(false)
    expect(isSafeReleaseUrl("https://github.com/anomalyco/opencode/releases")).toBe(false)
  })

  test("returns the newer release when GitHub responds cleanly", async () => {
    const fetcher = async () =>
      new Response(
        JSON.stringify([
          {
            tag_name: "v0.1.0-beta.2",
            draft: false,
            prerelease: true,
            html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0-beta.2`,
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      )

    expect(await checkLatestGitHubRelease({ currentVersion: "0.1.0-beta.1", fetcher })).toEqual({
      version: "0.1.0-beta.2",
      url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0-beta.2`,
    })
  })

  test("fails silently when offline, rate-limited, or receiving invalid JSON", async () => {
    const offline = async (): Promise<Response> => {
      throw new TypeError("fetch failed")
    }

    const rateLimited = async () => new Response("rate limited", { status: 403 })

    const malformed = async () => new Response("not-json", { status: 200 })

    expect(await checkLatestGitHubRelease({ currentVersion: "0.1.0-beta.1", fetcher: offline })).toBeUndefined()
    expect(await checkLatestGitHubRelease({ currentVersion: "0.1.0-beta.1", fetcher: rateLimited })).toBeUndefined()
    expect(await checkLatestGitHubRelease({ currentVersion: "0.1.0-beta.1", fetcher: malformed })).toBeUndefined()
  })
})
