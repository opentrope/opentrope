/** @jsxImportSource @opentui/solid */
// Thin builtin OpenTrope Story plugin integrating @opentrope/tui-story into @opencode/tui.
// Wires 3-mode tab bar (plan / write / tavern), toggleable story sidebar panels, full Story Workbench panel,
// live HTTP + SSE State Store synchronization, and real server API actions.

import { Plugin } from "@opencode/plugin/tui"
import type { SwitchesStateResponse } from "@opencode/core/opentrope/contract"
import { createEffect, createMemo, createRoot, createSignal, onCleanup, Show, untrack, useContext } from "solid-js"
import {
  createFloorBranchController,
  createModeController,
  createOutlineTreeController,
  createSwitchPanelController,
  createVariablePanelController,
  isPrimaryMode,
  ModeTabBar,
  normalizeStoryLocale,
  StorySidebar,
  StoryWorkbench,
  tr,
  type GreetingOption,
  type OverlayProfile,
  type PresetDefinition,
  type PresetFileOption,
  type PresetOverlayBundle,
  type PrimaryMode,
  type StoryLocale,
  type StoryPanelTab,
  type StoryPanelsBundle,
  type StorySyncStatus,
  type StyleGuideSectionItem,
  type WorldbookSwitchGroup,
} from "@opentrope/tui-story"
import { useOptionalConfig } from "../../config"
import { ClientContext } from "../../context/client"
import { DataContext } from "../../context/data"
import { useLocal } from "../../context/local"
import { DialogOpenTropeConfig, type OpenTropeConfigTab } from "./dialog-opentrope-config"
import { DialogPresetStudio } from "./dialog-preset-studio"
import {
  createStoryLiveBridge,
  type StoryLiveBridge,
  type StoryServerConnection,
} from "./live-sync"
import {
  adaptHostThemeToStoryPalette,
  extractOpenTropeConfig,
  getGlobalStoryModeOverride,
  isStorySessionActive,
  setGlobalStoryModeOverrideValue,
} from "./state"

const STORY_PANEL_NAME = "story-workbench"

export interface StoryRuntimeOptions {
  readonly getConnection?: () => StoryServerConnection | undefined
  readonly onOpenStudio?: () => void
  readonly initialLocale?: StoryLocale
  readonly reconnect?: {
    readonly initialDelayMs?: number
    readonly maxDelayMs?: number
  }
}

export interface StorySessionRuntime {
  readonly bundle: StoryPanelsBundle
  readonly live: StoryLiveBridge
  readonly locale: () => StoryLocale
  readonly setLocale: (locale: StoryLocale) => void
  readonly syncStatus: () => StorySyncStatus
  readonly syncError: () => string | null
  readonly sidebarOpen: () => boolean
  readonly toggleSidebar: () => void
  readonly activeTab: () => StoryPanelTab
  readonly setActiveTab: (tab: StoryPanelTab) => void
  readonly storyActive: () => boolean
  readonly setModeSynced: (mode: PrimaryMode) => void
  readonly cycleModeSynced: () => PrimaryMode
  readonly refreshWorkspace: (dir?: string) => Promise<boolean>
  readonly attachServerConnection: (connection: StoryServerConnection | undefined) => void
  readonly attachConfigDocuments: (docs: readonly { readonly type: string; readonly info?: unknown }[] | undefined) => void
  readonly attachAgentSetter: (setter: ((id: string) => void) | undefined) => void
  readonly setActiveSessionDirectory: (dir: string | undefined) => void
  readonly dispose: () => void
}

function readConnectionFromOptions(
  opts: Readonly<Record<string, unknown>> | undefined,
): StoryServerConnection | undefined {
  if (!opts) return undefined
  const baseUrl =
    typeof opts.baseUrl === "string"
      ? opts.baseUrl
      : typeof opts.serverUrl === "string"
        ? opts.serverUrl
        : undefined
  if (!baseUrl) return undefined
  const headers =
    opts.headers && typeof opts.headers === "object"
      ? (opts.headers as Readonly<Record<string, string>>)
      : undefined
  const auth =
    opts.auth && typeof opts.auth === "object" && typeof (opts.auth as Record<string, unknown>).password === "string"
      ? (opts.auth as { readonly username?: string; readonly password: string })
      : undefined
  const fetchFn = typeof opts.fetch === "function" ? (opts.fetch as typeof globalThis.fetch) : undefined
  return { baseUrl, headers, auth, fetch: fetchFn }
}

export function createStoryRuntime(
  context: Plugin.Context,
  options?: StoryRuntimeOptions,
): StorySessionRuntime {
  const [sidebarOpen, setSidebarOpen] = createSignal(true)
  const [activeTab, setActiveTab] = createSignal<StoryPanelTab>("variables")
  const [locale, setLocaleSignal] = createSignal<StoryLocale>(options?.initialLocale ?? "en")
  const [attachedConnection, setAttachedConnection] = createSignal<StoryServerConnection | undefined>(undefined)
  const [attachedConfigDocs, setAttachedConfigDocs] = createSignal<
    readonly { readonly type: string; readonly info?: unknown }[] | undefined
  >(undefined)
  const [sessionDir, setSessionDir] = createSignal<string | undefined>(undefined)
  const [switchController, setSwitchController] = createSignal<
    ReturnType<typeof createSwitchPanelController> | undefined
  >(undefined)

  const hostDataDirect = useContext(DataContext)
  const hostClientDirect = useContext(ClientContext)
  let attachedAgentSetter: ((id: string) => void) | undefined

  const resolveConnection = (): StoryServerConnection | undefined => {
    const injected = options?.getConnection?.()
    if (injected?.baseUrl) return injected

    const attached = attachedConnection()
    if (attached?.baseUrl) return attached

    if (hostClientDirect?.url) {
      return {
        baseUrl: hostClientDirect.url,
        headers: hostClientDirect.headers,
      }
    }

    return readConnectionFromOptions(context.options)
  }

  const activeDirectory = createMemo(
    () => sessionDir() || context.location?.directory || context.data.location.default().directory || "",
  )

  const configInfo = createMemo(() => {
    const attached = attachedConfigDocs()
    if (attached !== undefined) {
      return extractOpenTropeConfig(attached)
    }
    const loc = context.location ?? context.data.location.default()
    const docs = hostDataDirect?.location.config.list(loc)
    return extractOpenTropeConfig(docs)
  })

  const storyActive = createMemo(() => {
    const dir = activeDirectory()
    return isStorySessionActive({
      directory: dir,
      hasOpenTropeConfig: configInfo().configured,
      manualOverride: getGlobalStoryModeOverride(),
    })
  })

  let live!: StoryLiveBridge

  const mode = createModeController({
    initialMode: "write",
    initialLocale: locale(),
    onModeChange(next) {
      setGlobalStoryModeOverrideValue(true)
      void live.setModeOnServer(next)
    },
  })

  const variables = createVariablePanelController({ initialLocale: locale() })
  const outline = createOutlineTreeController({
    mode: mode.mode,
    onSelectFile(entry) {
      context.ui.toast.show({
        variant: "info",
        message: `${tr(locale(), "Selected story file", "选中书稿文件")}: ${entry.relativePath}`,
        duration: 2000,
      })
    },
  })

  const branches = createFloorBranchController({
    initialLocale: locale(),
    initialBranches: [
      { id: "main", name: "main", isMain: true, floorCount: 0, variableDiffCount: 0 },
    ],
    onSwitchBranch(branch) {
      mode.setActiveBranchName(branch.name)
      void live.switchBranchOnServer(branch)
    },
    onForkBranch(input) {
      mode.setActiveBranchName(input.newBranch.name)
      void live.forkBranchOnServer(input)
    },
    onSwitchSwipe(input) {
      void live.swipeFloorOnServer(input)
    },
    onRollback(input) {
      void live.rollbackBranchOnServer(input)
    },
    onConversionAction(request) {
      void live.convertFloorsOnServer(request)
    },
  })

  const createWiredSwitchController = (input: {
    readonly preset: PresetDefinition
    readonly initialOverlay?: Partial<PresetOverlayBundle>
    readonly initialMode: OverlayProfile
    readonly initialWorldbookGroups: readonly WorldbookSwitchGroup[]
    readonly initialStyleSections?: readonly StyleGuideSectionItem[]
    readonly initialAvailablePresets?: readonly PresetFileOption[]
    readonly initialHasGlobalDefault?: boolean
    readonly initialGreetings: readonly GreetingOption[]
    readonly initialGreetingIndex?: number
  }) =>
    createSwitchPanelController({
      preset: input.preset,
      initialOverlay: input.initialOverlay,
      initialMode: input.initialMode,
      initialLocale: locale(),
      initialWorldbookGroups: input.initialWorldbookGroups,
      initialStyleSections: input.initialStyleSections,
      initialAvailablePresets: input.initialAvailablePresets,
      initialHasGlobalDefault: input.initialHasGlobalDefault,
      initialGreetings: input.initialGreetings,
      initialGreetingIndex: input.initialGreetingIndex,
      onOverlayChange(bundle, detail) {
        void live.persistPresetOverlayOnServer(bundle, detail)
      },
      onWorldbookChange(groups, detail) {
        void live.persistWorldbookOnServer(groups, detail)
      },
      onSelectGreeting(greeting) {
        void live.persistGreetingOnServer(greeting)
      },
      onSaveAsGlobalDefault(bundle, mode) {
        void live.saveOverlayAsGlobalOnServer(bundle, mode)
      },
      onResetDefaults(mode) {
        void live.resetOverlayDefaultsOnServer(input.preset.id, mode)
      },
      onSelectPreset(presetId) {
        void live.selectPresetOnServer(presetId)
      },
      onOpenStudio: options?.onOpenStudio,
      onConvertGreetingToSeed(payload) {
        void live.persistGreetingOnServer({
          index: payload.greetingIndex,
          label: payload.label,
          rawText: payload.cleanSeedText,
          isPrimary: payload.greetingIndex === 0,
        })
        context.ui.toast.show({
          variant: "success",
          message: tr(
            locale(),
            `Extracted "${payload.label}" as Ch.1 outline seed (${payload.cleanSeedText.length} chars)`,
            `已提取「${payload.label}」为第1章细纲种子（${payload.cleanSeedText.length}字）`,
          ),
          duration: 2800,
        })
      },
    })

  const syncSwitches = (res: SwitchesStateResponse) => {
    const hasSwitchAssets =
      Boolean(res.preset) ||
      res.worldbookGroups.length > 0 ||
      res.greetings.length > 0 ||
      (res.styleSections?.length ?? 0) > 0
    if (!hasSwitchAssets) return

    const preset: PresetDefinition = res.preset ?? {
      id: "workspace-default",
      name: tr(locale(), "Default Preset", "默认预设"),
      prompts: [],
      regexScripts: [],
    }
    const overlay = res.overlay
      ? {
          presetId: res.overlay.presetId,
          presetName: res.overlay.presetName,
          tavern: res.overlay.tavern,
          write: res.overlay.write,
          ...(res.overlay.plan ? { plan: res.overlay.plan } : {}),
          ...(res.overlay.build ? { build: res.overlay.build } : {}),
        }
      : undefined

    const existing = switchController()
    if (!existing) {
      setSwitchController(
        createWiredSwitchController({
          preset,
          initialOverlay: overlay,
          initialMode: res.activeOverlayMode,
          initialWorldbookGroups: res.worldbookGroups,
          initialStyleSections: res.styleSections ?? [],
          initialAvailablePresets: res.availablePresets ?? [],
          initialHasGlobalDefault: res.hasGlobalDefault ?? false,
          initialGreetings: res.greetings,
          initialGreetingIndex: res.selectedGreetingIndex,
        }),
      )
      return
    }

    existing.syncState({
      preset: res.preset,
      overlay,
      activeOverlayMode: res.activeOverlayMode,
      worldbookGroups: res.worldbookGroups,
      styleSections: res.styleSections ?? [],
      availablePresets: res.availablePresets ?? [],
      hasGlobalDefault: res.hasGlobalDefault ?? false,
      greetings: res.greetings,
      selectedGreetingIndex: res.selectedGreetingIndex,
    })
  }

  const hydrateSwitchesFromDisk = (input: {
    readonly preset?: PresetDefinition
    readonly worldbookGroups: readonly WorldbookSwitchGroup[]
    readonly greetings: readonly GreetingOption[]
  }) => {
    const preset: PresetDefinition = input.preset ?? {
      id: "workspace-default",
      name: tr(locale(), "Default Preset", "默认预设"),
      prompts: [],
      regexScripts: [],
    }
    const existing = switchController()
    if (!existing) {
      setSwitchController(
        createWiredSwitchController({
          preset,
          initialMode: mode.policy().overlayProfile,
          initialWorldbookGroups: input.worldbookGroups,
          initialGreetings: input.greetings,
        }),
      )
      return
    }
    existing.syncState({
      preset: input.preset,
      worldbookGroups: input.worldbookGroups,
      greetings: input.greetings,
    })
  }

  live = createStoryLiveBridge({
    getConnection: resolveConnection,
    getDirectory: () => activeDirectory() || undefined,
    getLocale: locale,
    mode,
    variables,
    outline,
    branches,
    getSwitches: switchController,
    syncSwitches,
    hydrateSwitchesFromDisk,
    showToast: (toast) => context.ui.toast.show(toast),
    reconnect: options?.reconnect,
  })

  createEffect(() => {
    const cfg = configInfo()
    mode.setPresetBindings(cfg.presetBindings)
    if (cfg.defaultMode && !getGlobalStoryModeOverride()) {
      mode.syncMode(cfg.defaultMode)
    }
  })

  createEffect(() => {
    const currentModel = context.ui.model.current()
    if (currentModel) {
      mode.setModelSelection(currentModel.providerID, currentModel.modelID)
    }
  })

  // Live SSE State Store subscription & initial HTTP hydration with automatic reconnect + clean disposal
  createEffect(() => {
    const dir = activeDirectory()
    const active = storyActive()
    const conn = resolveConnection()
    const baseUrl = conn?.baseUrl
    const authSig = conn?.headers?.Authorization ?? conn?.headers?.authorization ?? conn?.auth?.password

    if (!dir || !active) {
      untrack(() => live.disconnect())
      return
    }

    // Track server URL & credentials reactively so connecting/reconnecting ClientProvider re-establishes live SSE
    void baseUrl
    void authSig
    const stop = untrack(() => live.connect(dir))
    onCleanup(() => {
      stop()
    })
  })

  onCleanup(() => {
    live.disconnect()
  })

  const setLocale = (next: StoryLocale) => {
    setLocaleSignal(next)
    mode.setLocale(next)
    variables.setLocale(next)
    branches.setLocale(next)
    switchController()?.setLocale(next)
  }

  const bundle: StoryPanelsBundle = {
    mode,
    variables,
    outline,
    branches,
    get switches() {
      return switchController()
    },
    syncStatus: live.syncStatus,
    syncError: live.syncError,
    locale,
  }

  const setModeSynced = (next: PrimaryMode) => {
    mode.setMode(next)
    attachedAgentSetter?.(next)
    const sw = switchController()
    if (sw) sw.setActiveOverlayMode(next === "tavern" ? "tavern" : "write")
  }

  const cycleModeSynced = (): PrimaryMode => {
    const next = mode.cycleMode(1)
    attachedAgentSetter?.(next)
    const sw = switchController()
    if (sw) sw.setActiveOverlayMode(next === "tavern" ? "tavern" : "write")
    return next
  }

  const refreshWorkspace = async (directory?: string): Promise<boolean> => {
    const targetDir = directory ?? activeDirectory()
    if (!targetDir) return false
    return live.hydrateAll(targetDir)
  }

  return {
    bundle,
    live,
    locale,
    setLocale,
    syncStatus: live.syncStatus,
    syncError: live.syncError,
    sidebarOpen,
    toggleSidebar: () => setSidebarOpen((v) => !v),
    activeTab,
    setActiveTab,
    storyActive,
    setModeSynced,
    cycleModeSynced,
    refreshWorkspace,
    attachServerConnection: setAttachedConnection,
    attachConfigDocuments: setAttachedConfigDocs,
    attachAgentSetter: (setter) => {
      attachedAgentSetter = setter
    },
    setActiveSessionDirectory: setSessionDir,
    dispose: () => live.disconnect(),
  }
}

/**
 * Headless connector mounted in the `app` slot (inside `ClientProvider` & `DataProvider`)
 * so the story runtime receives reactive server URL, auth credentials, and host config documents.
 */
export function StoryRuntimeConnector(props: {
  readonly context: Plugin.Context
  readonly runtime: StorySessionRuntime
}) {
  const clientCtx = useContext(ClientContext)
  const hostData = useContext(DataContext)
  const hostConfig = useOptionalConfig()

  createEffect(() => {
    props.runtime.setLocale(normalizeStoryLocale(hostConfig?.data.locale))
  })

  createEffect(() => {
    if (!clientCtx) {
      props.runtime.attachServerConnection(undefined)
      return
    }
    // Re-read url & headers whenever ClientProvider's connection transitions (e.g. after server restart)
    const status = clientCtx.connection.status()
    void status
    props.runtime.attachServerConnection({
      baseUrl: clientCtx.url,
      headers: clientCtx.headers,
    })
  })

  createEffect(() => {
    const loc = props.context.location ?? props.context.data.location.default()
    const docs = hostData?.location.config.list(loc)
    props.runtime.attachConfigDocuments(docs)
  })

  onCleanup(() => {
    props.runtime.attachServerConnection(undefined)
    props.runtime.attachConfigDocuments(undefined)
  })

  return null
}

export function StoryComposerModeBar(props: {
  readonly context: Plugin.Context
  readonly runtime: StorySessionRuntime
  readonly sessionID: string
}) {
  const local = useLocal()
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const directory = createMemo(() => session()?.location.directory ?? props.context.location?.directory)
  const activeAgentId = createMemo(() => local.agent.current()?.id)

  createEffect(() => {
    const dir = directory()
    if (dir) props.runtime.setActiveSessionDirectory(dir)
  })

  createEffect(() => {
    props.runtime.attachAgentSetter((id) => {
      if (local.agent.list().some((a) => a.id === id)) {
        local.agent.set(id)
      }
    })
    onCleanup(() => {
      props.runtime.attachAgentSetter(undefined)
    })
  })

  createEffect(() => {
    const id = activeAgentId()
    if (isPrimaryMode(id) && props.runtime.storyActive()) {
      props.runtime.bundle.mode.syncMode(id)
    }
  })

  const visible = createMemo(() =>
    isStorySessionActive({
      agentId: activeAgentId(),
      directory: directory(),
      manualOverride: props.runtime.storyActive(),
    }),
  )

  const isBuildIsolated = createMemo(() => activeAgentId() === "build")
  const theme = createMemo(() => adaptHostThemeToStoryPalette(props.context.theme))

  return (
    <Show when={visible()}>
      <box paddingBottom={1}>
        <Show when={isBuildIsolated()}>
          <text fg={theme().textMuted}>[build · isolated preset mode]</text>
        </Show>
        <ModeTabBar
          controller={{
            ...props.runtime.bundle.mode,
            setMode(next) {
              props.runtime.setModeSynced(next)
            },
          }}
          theme={theme()}
          locale={props.runtime.locale()}
          compact
          onOpenWorkbench={() => props.context.ui.panel.open(STORY_PANEL_NAME)}
          onToggleSidebar={props.runtime.toggleSidebar}
        />
      </box>
    </Show>
  )
}

export function StorySidebarSlot(props: {
  readonly context: Plugin.Context
  readonly runtime: StorySessionRuntime
  readonly sessionID: string
  readonly onOpenStudio?: () => void
}) {
  const local = useLocal()
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const directory = createMemo(() => session()?.location.directory ?? props.context.location?.directory)

  createEffect(() => {
    const dir = directory()
    if (dir) props.runtime.setActiveSessionDirectory(dir)
  })

  const visible = createMemo(
    () =>
      props.runtime.sidebarOpen() &&
      isStorySessionActive({
        agentId: local.agent.current()?.id,
        directory: directory(),
        manualOverride: props.runtime.storyActive(),
      }),
  )

  const theme = createMemo(() => adaptHostThemeToStoryPalette(props.context.theme))

  return (
    <Show when={visible()}>
      <StorySidebar
        bundle={props.runtime.bundle}
        activeTab={props.runtime.activeTab()}
        onTabChange={props.runtime.setActiveTab}
        onExpandWorkbench={(tab) => {
          props.runtime.setActiveTab(tab)
          props.context.ui.panel.open(STORY_PANEL_NAME)
        }}
        onOpenStudio={props.onOpenStudio}
        theme={theme()}
        locale={props.runtime.locale()}
      />
    </Show>
  )
}

export default Plugin.define({
  id: "opentrope.story",
  setup(context) {
    let disposeRoot: (() => void) | undefined
    const openPresetStudio = () => {
      const dir = context.location?.directory ?? context.data.location.default().directory
      context.ui.dialog.show(() => (
        <DialogPresetStudio controller={runtime.bundle.switches} dir={dir} locale={runtime.locale()} />
      ))
      context.ui.dialog.set({ size: "xlarge", centered: true })
    }

    const openConfigHub = (initialTab?: OpenTropeConfigTab) => {
      const dir = context.location?.directory ?? context.data.location.default().directory
      context.ui.dialog.show(() => (
        <DialogOpenTropeConfig
          initialTab={initialTab}
          dir={dir}
          locale={runtime.locale()}
          onUpdated={() => {
            if (dir) void runtime.refreshWorkspace(dir)
          }}
        />
      ))
      context.ui.dialog.set({ size: "xlarge", centered: true })
    }

    const runtime = createRoot((dispose) => {
      disposeRoot = dispose
      return createStoryRuntime(context, { onOpenStudio: openPresetStudio })
    })

    const openWorkbench = (tab?: StoryPanelTab) => {
      setGlobalStoryModeOverrideValue(true)
      const dir = context.location?.directory ?? context.data.location.default().directory
      if (dir) void runtime.refreshWorkspace(dir)
      if (tab) runtime.setActiveTab(tab)
      context.ui.panel.open(STORY_PANEL_NAME)
    }

    context.ui.slot({
      append: "app",
      render: () => <StoryRuntimeConnector context={context} runtime={runtime} />,
    })

    context.ui.slot({
      prepend: "session.composer.top",
      render: (props) => <StoryComposerModeBar context={context} runtime={runtime} sessionID={props.sessionID} />,
    })

    context.ui.slot({
      prepend: "sidebar.content",
      render: (props) => (
        <StorySidebarSlot context={context} runtime={runtime} sessionID={props.sessionID} onOpenStudio={openPresetStudio} />
      ),
    })

    context.ui.slot({
      append: "session.panel",
      render: (panel) => (
        <Show when={panel.name === STORY_PANEL_NAME}>
          <StoryWorkbench
            bundle={runtime.bundle}
            activeTab={runtime.activeTab()}
            onTabChange={runtime.setActiveTab}
            onClose={panel.close}
            onToggleFullscreen={panel.toggleFullscreen}
            onOpenStudio={openPresetStudio}
            theme={adaptHostThemeToStoryPalette(context.theme)}
            locale={runtime.locale()}
          />
        </Show>
      ),
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "opentrope.mode.plan",
          title: tr(runtime.locale(), "OpenTrope: Switch to Plan mode (body read-only)", "OpenTrope: 切换至 Plan 模式 (策划排纲 · 正文只读)"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => runtime.setModeSynced("plan"),
        },
        {
          id: "opentrope.mode.write",
          title: tr(runtime.locale(), "OpenTrope: Switch to Write mode (manuscript prose)", "OpenTrope: 切换至 Write 模式 (正文落盘)"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => runtime.setModeSynced("write"),
        },
        {
          id: "opentrope.mode.tavern",
          title: tr(runtime.locale(), "OpenTrope: Switch to Tavern mode (branch roleplay)", "OpenTrope: 切换至 Tavern 模式 (剧场推演)"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => runtime.setModeSynced("tavern"),
        },
        {
          id: "opentrope.mode.cycle",
          title: tr(runtime.locale(), "OpenTrope: Cycle Story Mode (plan / write / tavern)", "OpenTrope: 轮换创作模式 (plan / write / tavern)"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => {
            runtime.cycleModeSynced()
          },
        },
        {
          id: "opentrope.sidebar.toggle",
          title: runtime.sidebarOpen()
            ? tr(runtime.locale(), "OpenTrope: Hide story sidebar panels", "OpenTrope: 隐藏创作侧栏")
            : tr(runtime.locale(), "OpenTrope: Show story sidebar panels", "OpenTrope: 显示创作侧栏"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => {
            setGlobalStoryModeOverrideValue(true)
            runtime.toggleSidebar()
          },
        },
        {
          id: "opentrope.sync.refresh",
          title: tr(runtime.locale(), "OpenTrope: Refresh live story state from server", "OpenTrope: 从服务端刷新故事状态"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: async () => {
            setGlobalStoryModeOverrideValue(true)
            await runtime.refreshWorkspace()
          },
        },
        {
          id: "opentrope.workbench.open",
          title: tr(runtime.locale(), "OpenTrope: Open Story Workbench", "OpenTrope: 打开写作工作台"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench(),
        },
        {
          id: "opentrope.workbench.variables",
          title: tr(runtime.locale(), "OpenTrope: Open Variable Panel", "OpenTrope: 打开动态变量面板"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("variables"),
        },
        {
          id: "opentrope.workbench.outline",
          title: tr(runtime.locale(), "OpenTrope: Open Outline & Chapter Tree", "OpenTrope: 打开大纲章节树"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("outline"),
        },
        {
          id: "opentrope.workbench.branches",
          title: tr(runtime.locale(), "OpenTrope: Open Floor Log & Branches", "OpenTrope: 打开楼层与分支面板"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("branches"),
        },
        {
          id: "opentrope.workbench.switches",
          title: tr(runtime.locale(), "OpenTrope: Open Preset & Worldbook Switches", "OpenTrope: 打开预设与世界书开关"),
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("switches"),
        },
        {
          id: "opentrope.config.open",
          title: tr(runtime.locale(), "OpenTrope: Open Config Hub (Providers / Slots / Presets)", "OpenTrope: 打开配置中心（渠道 / 槽位 / 预设绑定）"),
          group: "OpenTrope",
          slash: { name: "opentrope-config" },
          palette: true,
          bind: false,
          run: () => openConfigHub("providers"),
        },
        {
          id: "opentrope.studio.open",
          title: tr(runtime.locale(), "OpenTrope: Open Preset Studio", "OpenTrope: 打开预设工坊 (Preset Studio)"),
          group: "OpenTrope",
          slash: { name: "opentrope-studio" },
          palette: true,
          bind: false,
          run: () => openPresetStudio(),
        },
      ],
    }))

    return () => {
      runtime.dispose()
      disposeRoot?.()
      setGlobalStoryModeOverrideValue(false)
    }
  },
})
