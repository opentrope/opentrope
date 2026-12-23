import { app, shell } from "electron"
import { Effect } from "effect"
import { checkLatestGitHubRelease, GITHUB_RELEASES_PAGE_URL, isSafeReleaseUrl } from "./github-releases"
import type { Platform } from "./machine"

export type DesktopPlatform = Platform & {
  /** Retained for preference IPC compatibility; OpenTrope Desktop never downloads updates silently. */
  readonly setInstallOnQuit: (enabled: boolean) => void
  /** Always false because OpenTrope Desktop does not stage silent background updates. */
  readonly isPendingQuitInstall: () => boolean
}

export const make = Effect.fn("Updater.platform")(function* (
  _channel: string,
  _options: {
    readonly installOnQuit: boolean
    readonly onQuitPendingChanged?: () => void
  },
) {
  const currentVersion = app.getVersion()
  yield* Effect.logInfo("GitHub Releases update checker configured", { currentVersion })

  return {
    checkForUpdate: Effect.tryPromise({
      try: async () => {
        const latest = await checkLatestGitHubRelease({ currentVersion })

        if (!latest) return undefined

        return { mode: "external", version: latest.version, url: latest.url } as const
      },
      catch: (error) => error,
    }),
    stageUpdate: () => Effect.void,
    installAndRestart: Effect.fail(new Error("Automatic installation is disabled; download from GitHub Releases")),
    externalInstall: (url) =>
      Effect.tryPromise({
        try: () => shell.openExternal(isSafeReleaseUrl(url) ? url : GITHUB_RELEASES_PAGE_URL),
        catch: (error) => error,
      }),
    setInstallOnQuit: (_enabled: boolean) => {},
    isPendingQuitInstall: () => false,
  } satisfies DesktopPlatform
})
