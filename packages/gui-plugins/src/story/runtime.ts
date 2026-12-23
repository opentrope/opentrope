import {
  createOpenTropeClient,
  type BranchesStateResponse,
  type ConfigPresetBindingsResponse,
  type ConfigProvidersResponse,
  type ConfigSettingsResponse,
  type ConfigSlotsResponse,
  type ConfigWriteScope,
  type JsonPatchOperationDto,
  type LocaleDto,
  type OpenTropeClient,
  type OpenTropeSseEvent,
  type OverlayProfileMode,
  type StoryOutlineResponse,
  type StoryStateSnapshotResponse,
  type SwitchesStateResponse,
} from "@opencode/client/opentrope"
import { createKeyed, type MountedSession, type ServerRef, type SetupContext } from "@opencode/plugin/gui"
import { Option, Schema } from "effect"
import { createContext, createMemo, onCleanup, useContext } from "solid-js"
import { createStore } from "solid-js/store"
import { createSendReplyRateLimiter } from "./csp-bridge"
import { resolveStoryLocale, translateStory, type StoryMessageKey } from "./i18n"
import type definition from "./index"

export type StoryWizardTab = "init" | "import" | "pack"

export interface StoryOpeners {
  openHub(): void
  openStudio(): void
  openWizards(tab?: StoryWizardTab): void
  toggleWorkbench(session?: MountedSession): void
}

export interface StoryStoreData {
  state: StoryStateSnapshotResponse | undefined
  outline: StoryOutlineResponse | undefined
  branches: BranchesStateResponse | undefined
  switches: SwitchesStateResponse | undefined
  providers: ConfigProvidersResponse | undefined
  slots: ConfigSlotsResponse | undefined
  presetBindings: ConfigPresetBindingsResponse | undefined
  settings: ConfigSettingsResponse | undefined
  locale: LocaleDto
  selectedMode: OverlayProfileMode | undefined
  xbgetvarMapDetected: boolean
  loadingState: boolean
  loadingOutline: boolean
  loadingBranches: boolean
  loadingSwitches: boolean
  loadingConfig: boolean
  lastError: string | undefined
}

const decodeJsonRecord = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))

export function toSafeJsonVariables(
  state: StoryStateSnapshotResponse | undefined,
): Readonly<Record<string, Schema.Json>> {
  if (!state) return {}

  return Option.getOrElse(decodeJsonRecord(state.variables), () => ({}))
}

export interface StoryRuntime {
  readonly data: StoryStoreData
  readonly locale: () => LocaleDto
  readonly activeMode: () => OverlayProfileMode
  readonly sandboxEnabled: () => boolean
  readonly activeServer: () => ServerRef | undefined
  readonly activeDirectory: () => string | undefined
  readonly client: () => OpenTropeClient | undefined
  t(key: StoryMessageKey, params?: Readonly<Record<string, string | number | boolean>>): string
  refreshState(): Promise<void>
  refreshOutline(): Promise<void>
  refreshBranches(): Promise<void>
  refreshSwitches(): Promise<void>
  refreshConfig(): Promise<void>
  refreshAll(): Promise<void>
  setMode(mode: OverlayProfileMode): Promise<void>
  setLocale(locale: LocaleDto): Promise<void>
  setSandboxEnabled(enabled: boolean, scope: ConfigWriteScope): Promise<void>
  patchVariables(operations: readonly JsonPatchOperationDto[], summaryNote?: string): Promise<boolean>
  undoVariables(): Promise<boolean>
  fillComposer(text: string): Promise<void>
  sendSandboxReply(text: string, session?: MountedSession): Promise<boolean>
  openWorkspaceFile(relativePath: string, session?: MountedSession): void
  openHub(): void
  openStudio(): void
  openWizards(tab?: StoryWizardTab): void
  toggleWorkbench(session?: MountedSession): void
  openSettings(): void
}

export function createStoryRuntime(ctx: SetupContext<typeof definition>, openers: StoryOpeners): StoryRuntime {
  const [data, setData] = createStore<StoryStoreData>({
    state: undefined,
    outline: undefined,
    branches: undefined,
    switches: undefined,
    providers: undefined,
    slots: undefined,
    presetBindings: undefined,
    settings: undefined,
    locale: resolveStoryLocale(ctx.locale.locale()),
    selectedMode: undefined,
    xbgetvarMapDetected: false,
    loadingState: false,
    loadingOutline: false,
    loadingBranches: false,
    loadingSwitches: false,
    loadingConfig: false,
    lastError: undefined,
  })

  const replyRateLimiter = createSendReplyRateLimiter()

  const activeServer = createMemo<ServerRef | undefined>(() => {
    const currentSession = ctx.sessions.current()

    if (currentSession?.server) return currentSession.server

    const listed = ctx.servers
      .list()
      .map((id) => ctx.servers.get(id))
      .filter((server): server is ServerRef => server !== undefined)

    return listed.find((server) => server.builtin) ?? listed.find((server) => server.connected) ?? listed[0]
  })

  const activeDirectory = createMemo<string | undefined>(() => ctx.sessions.current()?.directory)

  const client = createMemo<OpenTropeClient | undefined>(() => {
    const server = activeServer()

    if (!server?.url) return undefined

    return createOpenTropeClient({
      baseUrl: server.url,
      auth: server.password ? { password: server.password } : undefined,
      defaultDir: activeDirectory(),
    })
  })

  const locale = () => data.locale

  const activeMode = (): OverlayProfileMode => data.selectedMode ?? data.state?.mode ?? "write"

  const sandboxEnabled = () => data.settings?.effective.desktop_html_sandbox === true

  const t = (key: StoryMessageKey, params?: Readonly<Record<string, string | number | boolean>>) =>
    translateStory(data.locale, key, params)

  const reportError = (cause: Error | string) => {
    const message = cause instanceof Error ? cause.message : cause

    setData("lastError", message)
    ctx.toast.show({ variant: "error", title: t("common.requestFailed"), description: message })
  }

  const normalizeCause = (cause: Error | string | number | boolean | null | undefined) =>
    cause instanceof Error ? cause : String(cause)

  const refreshState = async () => {
    const api = client()

    if (!api) return
    setData("loadingState", true)

    await api
      .getState({ dir: activeDirectory() })
      .then((snapshot) => {
        if (!ctx.signal.aborted) setData({ state: snapshot, lastError: undefined })
      })
      .catch((cause) => {
        if (!ctx.signal.aborted) setData("lastError", cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!ctx.signal.aborted) setData("loadingState", false)
      })
  }

  const refreshOutline = async () => {
    const api = client()

    if (!api) return
    setData("loadingOutline", true)

    await api
      .getOutline({ dir: activeDirectory() })
      .then((outline) => {
        if (!ctx.signal.aborted) setData({ outline, lastError: undefined })
      })
      .catch((cause) => {
        if (!ctx.signal.aborted) setData("lastError", cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!ctx.signal.aborted) setData("loadingOutline", false)
      })
  }

  const refreshBranches = async () => {
    const api = client()

    if (!api) return
    setData("loadingBranches", true)

    await api
      .getBranches({ dir: activeDirectory() })
      .then((branches) => {
        if (!ctx.signal.aborted) setData({ branches, lastError: undefined })
      })
      .catch((cause) => {
        if (!ctx.signal.aborted) setData("lastError", cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!ctx.signal.aborted) setData("loadingBranches", false)
      })
  }

  const refreshSwitches = async () => {
    const api = client()

    if (!api) return
    setData("loadingSwitches", true)

    await api
      .getSwitches({ dir: activeDirectory() })
      .then((switches) => {
        if (!ctx.signal.aborted) setData({ switches, lastError: undefined })
      })
      .catch((cause) => {
        if (!ctx.signal.aborted) setData("lastError", cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!ctx.signal.aborted) setData("loadingSwitches", false)
      })
  }

  const refreshConfig = async () => {
    const api = client()

    if (!api) return
    setData("loadingConfig", true)
    const dir = activeDirectory()

    await Promise.all([
      api.getConfigSettings({ dir }).then((settings) => {
        if (ctx.signal.aborted) return
        setData({ settings, locale: settings.effective.locale })
      }),
      api.getConfigProviders({ dir }).then((providers) => {
        if (!ctx.signal.aborted) setData("providers", providers)
      }),
      api.getConfigSlots({ dir }).then((slots) => {
        if (!ctx.signal.aborted) setData("slots", slots)
      }),
      api.getConfigPresetBindings({ dir }).then((presetBindings) => {
        if (!ctx.signal.aborted) setData("presetBindings", presetBindings)
      }),
    ])
      .catch((cause) => {
        if (!ctx.signal.aborted) setData("lastError", cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!ctx.signal.aborted) setData("loadingConfig", false)
      })
  }

  const refreshAll = async () => {
    await Promise.all([refreshConfig(), refreshState(), refreshOutline(), refreshBranches(), refreshSwitches()])
  }

  const handleSseEvent = (event: OpenTropeSseEvent) => {
    if (ctx.signal.aborted) return

    if (event.type === "opentrope.state.updated") {
      void refreshState()

      return
    }

    if (event.type === "opentrope.branch.updated") {
      void Promise.all([refreshBranches(), refreshState()])

      return
    }

    if (event.type === "opentrope.outline.updated") {
      void refreshOutline()

      return
    }

    if (event.type === "opentrope.switches.updated") {
      void refreshSwitches()

      return
    }

    if (event.type === "opentrope.config.updated") {
      void Promise.all([refreshConfig(), refreshState()])
    }
  }

  // Subscribe to live OpenTrope SSE events and sync state whenever server or workspace changes.
  createKeyed(
    () => {
      const server = activeServer()

      if (!server?.url) return undefined

      return { url: server.url, password: server.password ?? "", dir: activeDirectory() ?? "" }
    },
    (target) => {
      const api = createOpenTropeClient({
        baseUrl: target.url,
        auth: target.password ? { password: target.password } : undefined,
        defaultDir: target.dir || undefined,
      })

      void refreshAll()

      const sub = api.subscribeEvents({
        dir: target.dir || undefined,
        onEvent: handleSseEvent,
        signal: ctx.signal,
      })

      onCleanup(() => sub.close())
    },
    {
      equals: (prev, next) => prev.url === next.url && prev.password === next.password && prev.dir === next.dir,
      otherwise: () => {
        setData({
          state: undefined,
          outline: undefined,
          branches: undefined,
          switches: undefined,
        })
      },
    },
  )

  // Check whether `.opentrope/xbgetvar-map.json` exists in the mounted workspace.
  createKeyed(
    () => {
      const screen = ctx.screen.current()
      const session = ctx.sessions.current()

      if (!screen || !session) return undefined

      return { screen, dir: session.directory }
    },
    (target) => {
      let cancelled = false

      onCleanup(() => {
        cancelled = true
      })

      void target.screen.file
        .exists(".opentrope/xbgetvar-map.json")
        .then((present) => {
          if (!cancelled && !ctx.signal.aborted) setData("xbgetvarMapDetected", present)
        })
        .catch(() => {
          if (!cancelled && !ctx.signal.aborted) setData("xbgetvarMapDetected", false)
        })
    },
    {
      equals: (prev, next) => prev.screen === next.screen && prev.dir === next.dir,
      otherwise: () => setData("xbgetvarMapDetected", false),
    },
  )

  const setMode = async (mode: OverlayProfileMode) => {
    setData("selectedMode", mode)

    if (mode === "build") {
      ctx.toast.show({ variant: "success", title: t("mode.switched", { mode: t("mode.build") }) })

      return
    }

    const api = client()

    if (!api) return reportError(t("common.noServer"))

    await api
      .setMode({ dir: activeDirectory(), mode })
      .then(async () => {
        await refreshState()
        ctx.toast.show({ variant: "success", title: t("mode.switched", { mode: t(`mode.${mode}`) }) })
      })
      .catch((cause) => reportError(normalizeCause(cause)))
  }

  const setLocale = async (nextLocale: LocaleDto) => {
    setData("locale", nextLocale)
    const api = client()

    if (!api) return

    await api
      .updateConfigSettings({ dir: activeDirectory(), scope: "global", locale: nextLocale })
      .then((settings) => {
        if (!ctx.signal.aborted) setData({ settings, locale: settings.effective.locale })
      })
      .catch((cause) => reportError(normalizeCause(cause)))
  }

  const setSandboxEnabled = async (enabled: boolean, scope: ConfigWriteScope) => {
    const api = client()

    if (!api) return reportError(t("common.noServer"))

    await api
      .updateConfigSettings({ dir: activeDirectory(), scope, desktop_html_sandbox: enabled })
      .then((settings) => {
        if (!ctx.signal.aborted) setData("settings", settings)
        ctx.toast.show({ variant: "success", title: t("common.saved") })
      })
      .catch((cause) => reportError(normalizeCause(cause)))
  }

  const undoVariables = async (): Promise<boolean> => {
    const api = client()

    if (!api) {
      reportError(t("common.noServer"))

      return false
    }

    return api
      .patchVariables({ dir: activeDirectory(), undo: true })
      .then(async () => {
        await refreshState()
        ctx.toast.show({ variant: "success", title: t("workbench.vars.undone") })

        return true
      })
      .catch((cause) => {
        reportError(normalizeCause(cause))

        return false
      })
  }

  const patchVariables = async (
    operations: readonly JsonPatchOperationDto[],
    summaryNote?: string,
  ): Promise<boolean> => {
    const api = client()

    if (!api) {
      reportError(t("common.noServer"))

      return false
    }

    return api
      .patchVariables({ dir: activeDirectory(), patch: operations, summaryNote })
      .then(async () => {
        await refreshState()
        ctx.toast.show({
          variant: "success",
          title: t("sandbox.varsPatched", { count: operations.length }),
          actions: [
            {
              label: t("sandbox.varsUndo"),
              run: () => void undoVariables(),
            },
          ],
        })

        return true
      })
      .catch((cause) => {
        reportError(normalizeCause(cause))

        return false
      })
  }

  const fillComposer = async (text: string) => {
    const screen = ctx.screen.current()

    if (screen) {
      screen.composer.setText(text)
      screen.composer.focus()
      ctx.toast.show({ variant: "default", title: t("sandbox.filledInput") })

      return
    }

    await ctx.system.copy(text)
    ctx.toast.show({ variant: "default", title: t("sandbox.copiedInput") })
  }

  const sendSandboxReply = async (text: string, session?: MountedSession): Promise<boolean> => {
    if (!replyRateLimiter.allow()) {
      ctx.toast.show({ variant: "error", title: t("sandbox.rateLimited") })

      return false
    }

    const target = session ?? ctx.sessions.current()

    if (!target?.id) {
      await fillComposer(text)

      return false
    }

    return target.server.data.session
      .prompt({ sessionID: target.id, text })
      .then(() => {
        ctx.toast.show({ variant: "success", title: t("sandbox.sentReply") })

        return true
      })
      .catch((cause) => {
        reportError(normalizeCause(cause))

        return false
      })
  }

  const openWorkspaceFile = (relativePath: string, session?: MountedSession) => {
    const target = session ?? ctx.sessions.current()

    ctx.links.open({ href: relativePath, exact: true, session: target })
  }

  return {
    data,
    locale,
    activeMode,
    sandboxEnabled,
    activeServer,
    activeDirectory,
    client,
    t,
    refreshState,
    refreshOutline,
    refreshBranches,
    refreshSwitches,
    refreshConfig,
    refreshAll,
    setMode,
    setLocale,
    setSandboxEnabled,
    patchVariables,
    undoVariables,
    fillComposer,
    sendSandboxReply,
    openWorkspaceFile,
    openHub: openers.openHub,
    openStudio: openers.openStudio,
    openWizards: openers.openWizards,
    toggleWorkbench: openers.toggleWorkbench,
    openSettings: () => ctx.layout.settings("opentrope"),
  }
}

export const StoryRuntimeContext = createContext<StoryRuntime>()

export function useStoryRuntime(): StoryRuntime {
  const runtime = useContext(StoryRuntimeContext)

  if (!runtime) throw new Error("StoryRuntimeContext is not provided")

  return runtime
}
