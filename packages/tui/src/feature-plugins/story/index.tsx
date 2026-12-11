/** @jsxImportSource @opentui/solid */
// Thin builtin OpenTrope Story plugin integrating @opentrope/tui-story into @opencode/tui.
// Wires 3-mode tab bar (plan / write / tavern), toggleable story sidebar panels, and full Story Workbench panel.

import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, createSignal, onCleanup, Show, useContext } from "solid-js"
import {
  createFloorBranchController,
  createModeController,
  createOutlineTreeController,
  createSwitchPanelController,
  createVariablePanelController,
  isPrimaryMode,
  ModeTabBar,
  StorySidebar,
  StoryWorkbench,
  type PrimaryMode,
  type StoryPanelTab,
  type StoryPanelsBundle,
} from "@opentrope/tui-story"
import { DataContext } from "../../context/data"
import { useLocal } from "../../context/local"
import {
  adaptHostThemeToStoryPalette,
  extractOpenTropeConfig,
  getGlobalStoryModeOverride,
  isStorySessionActive,
  loadStoryWorkspaceSnapshot,
  setGlobalStoryModeOverrideValue,
} from "./state"

const STORY_PANEL_NAME = "story-workbench"

interface StorySessionRuntime {
  readonly bundle: StoryPanelsBundle
  readonly sidebarOpen: () => boolean
  readonly toggleSidebar: () => void
  readonly activeTab: () => StoryPanelTab
  readonly setActiveTab: (tab: StoryPanelTab) => void
  readonly storyActive: () => boolean
  readonly setModeSynced: (mode: PrimaryMode) => void
  readonly cycleModeSynced: () => PrimaryMode
  readonly refreshWorkspace: (dir: string) => void
}

function createStoryRuntime(context: Plugin.Context): StorySessionRuntime {
  const [sidebarOpen, setSidebarOpen] = createSignal(true)
  const [activeTab, setActiveTab] = createSignal<StoryPanelTab>("variables")
  const [hydratedDir, setHydratedDir] = createSignal<string>("")

  const mode = createModeController({
    initialMode: "write",
    onModeChange(next) {
      setGlobalStoryModeOverrideValue(true)
      context.ui.toast.show({
        variant: "info",
        message:
          next === "plan"
            ? "已切换至 plan 策划模式（正文/ 物理只读保护）"
            : next === "write"
              ? "已切换至 write 正文落盘模式"
              : "已切换至 tavern 剧场推演模式",
        duration: 2400,
      })
    },
  })

  const variables = createVariablePanelController()
  const outline = createOutlineTreeController({
    mode: mode.mode,
    onSelectFile(entry) {
      context.ui.toast.show({
        variant: "info",
        message: `选中书稿文件: ${entry.relativePath}`,
        duration: 2000,
      })
    },
  })

  const branches = createFloorBranchController({
    initialBranches: [
      { id: "main", name: "main", isMain: true, floorCount: 0, variableDiffCount: 0 },
    ],
    onSwitchBranch(branch) {
      mode.setActiveBranchName(branch.name)
    },
    onForkBranch({ newBranch }) {
      mode.setActiveBranchName(newBranch.name)
      context.ui.toast.show({
        variant: "success",
        message: `已从章节快照 Fork 试戏分支: ${newBranch.name}`,
        duration: 2500,
      })
    },
    onConversionAction(request) {
      const actionLabel =
        request.kind === "extract_outline"
          ? "提炼为细纲"
          : request.kind === "polish_chapter"
            ? "润色收编为正文"
            : "合并变量回主线"
      context.ui.toast.show({
        variant: "info",
        message: `已触发「${actionLabel}」(${request.branchName}, #${request.fromFloor}-#${request.toFloor})`,
        duration: 3000,
      })
    },
  })

  const [switchController, setSwitchController] = createSignal<ReturnType<typeof createSwitchPanelController> | undefined>(
    undefined,
  )

  const refreshWorkspace = (directory: string) => {
    if (!directory || directory === hydratedDir()) return
    setHydratedDir(directory)
    const snapshot = loadStoryWorkspaceSnapshot(directory)
    outline.setTree(snapshot.roots, snapshot.summary)
    if (Object.keys(snapshot.variables).length > 0) {
      variables.setSnapshot(snapshot.variables, { previousTree: undefined })
    }
    if (snapshot.branches.length > 0) {
      branches.setBranches(snapshot.branches)
    }
    if (snapshot.preset || snapshot.greetings.length > 0) {
      setSwitchController(
        createSwitchPanelController({
          preset: snapshot.preset ?? {
            id: "workspace-default",
            name: "默认预设",
            prompts: [],
            regexScripts: [],
          },
          initialMode: mode.policy().overlayProfile,
          initialWorldbookGroups: snapshot.worldbookGroups,
          initialGreetings: snapshot.greetings,
        }),
      )
    }
  }

  const hostData = useContext(DataContext)
  const configInfo = createMemo(() => {
    const loc = context.location ?? context.data.location.default()
    const docs = hostData?.location.config.list(loc)
    return extractOpenTropeConfig(docs)
  })

  createEffect(() => {
    const cfg = configInfo()
    mode.setPresetBindings(cfg.presetBindings)
    if (cfg.defaultMode && !getGlobalStoryModeOverride()) {
      mode.setMode(cfg.defaultMode)
    }
  })

  createEffect(() => {
    const currentModel = context.ui.model.current()
    if (currentModel) {
      mode.setModelSelection(currentModel.providerID, currentModel.modelID)
    }
  })

  createEffect(() => {
    const dir = context.location?.directory ?? context.data.location.default().directory
    if (dir && isStorySessionActive({ directory: dir, hasOpenTropeConfig: configInfo().configured, manualOverride: getGlobalStoryModeOverride() })) {
      refreshWorkspace(dir)
    }
  })

  const storyActive = createMemo(() => {
    const dir = context.location?.directory ?? context.data.location.default().directory
    return isStorySessionActive({
      directory: dir,
      hasOpenTropeConfig: configInfo().configured,
      manualOverride: getGlobalStoryModeOverride(),
    })
  })

  const bundle: StoryPanelsBundle = {
    mode,
    variables,
    outline,
    branches,
    get switches() {
      return switchController()
    },
  }

  const setModeSynced = (next: PrimaryMode) => {
    mode.setMode(next)
    const sw = switchController()
    if (sw) sw.setActiveOverlayMode(next === "tavern" ? "tavern" : "write")
  }

  const cycleModeSynced = (): PrimaryMode => {
    const next = mode.cycleMode(1)
    const sw = switchController()
    if (sw) sw.setActiveOverlayMode(next === "tavern" ? "tavern" : "write")
    return next
  }

  return {
    bundle,
    sidebarOpen,
    toggleSidebar: () => setSidebarOpen((v) => !v),
    activeTab,
    setActiveTab,
    storyActive,
    setModeSynced,
    cycleModeSynced,
    refreshWorkspace,
  }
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
    const id = activeAgentId()
    if (isPrimaryMode(id) && props.runtime.storyActive()) {
      props.runtime.bundle.mode.setMode(id)
    }
  })

  const visible = createMemo(() =>
    isStorySessionActive({
      agentId: activeAgentId(),
      directory: directory(),
      manualOverride: props.runtime.storyActive(),
    }),
  )

  const theme = createMemo(() => adaptHostThemeToStoryPalette(props.context.theme))

  return (
    <Show when={visible()}>
      <box paddingBottom={1}>
        <ModeTabBar
          controller={{
            ...props.runtime.bundle.mode,
            setMode(next) {
              props.runtime.setModeSynced(next)
              if (local.agent.list().some((a) => a.id === next)) {
                local.agent.set(next)
              }
            },
          }}
          theme={theme()}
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
}) {
  const local = useLocal()
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const directory = createMemo(() => session()?.location.directory ?? props.context.location?.directory)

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
        theme={theme()}
      />
    </Show>
  )
}

export default Plugin.define({
  id: "opentrope.story",
  setup(context) {
    const runtime = createStoryRuntime(context)
    onCleanup(() => setGlobalStoryModeOverrideValue(false))

    const openWorkbench = (tab?: StoryPanelTab) => {
      setGlobalStoryModeOverrideValue(true)
      const dir = context.location?.directory ?? context.data.location.default().directory
      if (dir) runtime.refreshWorkspace(dir)
      if (tab) runtime.setActiveTab(tab)
      context.ui.panel.open(STORY_PANEL_NAME)
    }

    context.ui.slot({
      prepend: "session.composer.top",
      render: (props) => <StoryComposerModeBar context={context} runtime={runtime} sessionID={props.sessionID} />,
    })

    context.ui.slot({
      prepend: "sidebar.content",
      render: (props) => <StorySidebarSlot context={context} runtime={runtime} sessionID={props.sessionID} />,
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
            theme={adaptHostThemeToStoryPalette(context.theme)}
          />
        </Show>
      ),
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "opentrope.mode.plan",
          title: "OpenTrope: Switch to Plan mode (策划排纲 · 正文只读)",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => runtime.setModeSynced("plan"),
        },
        {
          id: "opentrope.mode.write",
          title: "OpenTrope: Switch to Write mode (正文落盘)",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => runtime.setModeSynced("write"),
        },
        {
          id: "opentrope.mode.tavern",
          title: "OpenTrope: Switch to Tavern mode (剧场推演)",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => runtime.setModeSynced("tavern"),
        },
        {
          id: "opentrope.mode.cycle",
          title: "OpenTrope: Cycle Story Mode (plan / write / tavern)",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => {
            runtime.cycleModeSynced()
          },
        },
        {
          id: "opentrope.sidebar.toggle",
          title: runtime.sidebarOpen() ? "OpenTrope: Hide story sidebar panels" : "OpenTrope: Show story sidebar panels",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => {
            setGlobalStoryModeOverrideValue(true)
            runtime.toggleSidebar()
          },
        },
        {
          id: "opentrope.workbench.open",
          title: "OpenTrope: Open Story Workbench",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench(),
        },
        {
          id: "opentrope.workbench.variables",
          title: "OpenTrope: Open Variable Panel",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("variables"),
        },
        {
          id: "opentrope.workbench.outline",
          title: "OpenTrope: Open Outline & Chapter Tree",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("outline"),
        },
        {
          id: "opentrope.workbench.branches",
          title: "OpenTrope: Open Floor Log & Branches",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("branches"),
        },
        {
          id: "opentrope.workbench.switches",
          title: "OpenTrope: Open Preset & Worldbook Switches",
          group: "OpenTrope",
          palette: true,
          bind: false,
          run: () => openWorkbench("switches"),
        },
      ],
    }))
  },
})
