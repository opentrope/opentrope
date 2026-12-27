import { lazy, onCleanup, Show, Suspense } from "solid-js"
import {
  CodeBlock,
  Command,
  MenuItem,
  SettingsPage,
  Slot,
  Style,
  type ClosedPanelTab,
  type MountedSession,
  type Plugin,
} from "@opencode/plugin/gui"
import { BuiltinPanel, onIdle, type BuiltinPanelTab } from "@opencode/plugin/gui/builtin"
import { StoryHeaderSlot } from "./header-slot"
import { TavernHtmlSandbox } from "./html-sandbox"
import type definition from "./index"
import {
  createStoryRuntime,
  StoryRuntimeContext,
  type StoryWizardTab,
  type StudioOpenOptions,
} from "./runtime"
import styles from "./story.css?inline"

const WORKBENCH_TAB_ID = "workbench"

const EDITOR_TAB_ID = "editor"

const BRANCH_DAG_TAB_ID = "branch-dag"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const StoryHubDialog = lazy(() => import("./hub-dialog"))
  const StoryPresetStudioDialog = lazy(() => import("./preset-studio-dialog"))
  const StoryWizardsDialog = lazy(() => import("./wizards-dialog"))
  const StoryWorkbenchPanel = lazy(() => import("./workbench-panel"))
  const StoryChapterEditorPanel = lazy(() => import("./chapter-editor-panel"))
  const StoryBranchDagPanel = lazy(() => import("./branch-dag-panel"))
  const StorySettingsPage = lazy(() => import("./settings-page"))

  onCleanup(
    onIdle(() => {
      void StoryWorkbenchPanel.preload()
      void StoryChapterEditorPanel.preload()
      void StoryBranchDagPanel.preload()
      void StorySettingsPage.preload()
    }),
  )

  const openHub = () => {
    ctx.dialogs.open((dialog) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StoryHubDialog dialog={dialog} />
        </Suspense>
      </StoryRuntimeContext.Provider>
    ))
  }

  const openStudio = (options?: StudioOpenOptions) => {
    ctx.dialogs.open((dialog) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StoryPresetStudioDialog
            dialog={dialog}
            initialTab={options?.tab}
            initialAssetPath={options?.assetPath}
          />
        </Suspense>
      </StoryRuntimeContext.Provider>
    ))
  }

  const openWizards = (initialTab?: StoryWizardTab) => {
    ctx.dialogs.open((dialog) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StoryWizardsDialog dialog={dialog} initialTab={initialTab} />
        </Suspense>
      </StoryRuntimeContext.Provider>
    ))
  }

  const toggleWorkbench = (session?: MountedSession) => {
    const target = session ?? ctx.sessions.current()

    if (!target) return
    ctx.layout.toggle(`${ctx.id}:${WORKBENCH_TAB_ID}`, target)
  }

  const openEditorPanel = (session?: MountedSession) => {
    const target = session ?? ctx.sessions.current()

    if (!target) return
    ctx.layout.open(`${ctx.id}:${EDITOR_TAB_ID}`, target, { tab: "select" })
  }

  const openBranchDagPanel = (session?: MountedSession) => {
    const target = session ?? ctx.sessions.current()

    if (!target) return
    ctx.layout.open(`${ctx.id}:${BRANCH_DAG_TAB_ID}`, target, { tab: "select" })
  }

  const runtime = createStoryRuntime(ctx, {
    openHub,
    openStudio,
    openWizards,
    toggleWorkbench,
    openEditorPanel,
    openBranchDagPanel,
  })

  const workbenchKey = () => `${ctx.id}:${WORKBENCH_TAB_ID}`
  const editorKey = () => `${ctx.id}:${EDITOR_TAB_ID}`
  const branchDagKey = () => `${ctx.id}:${BRANCH_DAG_TAB_ID}`

  // Stable panel tab object across session switches so trigger never remounts.
  const workbenchTab: BuiltinPanelTab = {
    id: WORKBENCH_TAB_ID,
    get title() {
      return runtime.t("workbench.title")
    },
    fallback: true,
    label: () => (
      <div class="flex items-center gap-1.5">
        <ctx.ui.Icon name="file-document" size="small" />
        <span>{runtime.t("workbench.title")}</span>
      </div>
    ),
  }

  const editorTab: BuiltinPanelTab = {
    id: EDITOR_TAB_ID,
    get title() {
      const active = runtime.activeEditorPath()

      if (!active) return runtime.t("editor.title")

      return active.split("/").pop() ?? active
    },
    label: (state) => (
      <div class="flex items-center gap-1.5">
        <ctx.ui.Icon name="pencil-line" size="small" />
        <span>{runtime.activeEditorPath()?.split("/").pop() ?? runtime.t("editor.title")}</span>
        <Show when={runtime.isEditorPathDirty(state.session.directory, runtime.activeEditorPath())}>
          <span data-slot="story-dirty-dot" />
        </Show>
      </div>
    ),
  }

  const branchDagTab: BuiltinPanelTab = {
    id: BRANCH_DAG_TAB_ID,
    get title() {
      return runtime.t("branchDag.panelTitle")
    },
    label: () => (
      <div class="flex items-center gap-1.5">
        <ctx.ui.Icon name="branch" size="small" />
        <span>{runtime.t("branchDag.panelTitle")}</span>
      </div>
    ),
  }

  ctx.add(Style, styles)

  // 1. Session header mode switcher, branch/preset status, and quick action triggers.
  ctx.add(Slot, {
    at: "session.header",
    order: 5,
    render: (input) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <StoryHeaderSlot session={input.session} active={input.active} compact={input.compact} />
      </StoryRuntimeContext.Provider>
    ),
  })

  // 2. Right-hand Story Workbench side panel (Variables, Outline & Chapters, Floors & Branches, Switches).
  ctx.add(BuiltinPanel, {
    id: WORKBENCH_TAB_ID,
    region: "side",
    width: 420,
    mobile: {
      get title() {
        return runtime.t("workbench.title")
      },
      order: 15,
      kind: "menu",
      icon: "file-document",
    },
    list: (input) => (input.open.includes(WORKBENCH_TAB_ID) ? [workbenchTab] : []),
    closed: (): ClosedPanelTab => ({ title: runtime.t("workbench.title"), icon: "file-document" }),
    render: (props) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StoryWorkbenchPanel session={props.session} />
        </Suspense>
      </StoryRuntimeContext.Provider>
    ),
  })

  // 2b. Wide dockable Split Chapter Markdown Editor side panel.
  ctx.add(BuiltinPanel, {
    id: EDITOR_TAB_ID,
    region: "side",
    width: 840,
    mobile: {
      get title() {
        return runtime.t("editor.title")
      },
      order: 16,
      kind: "menu",
      icon: "pencil-line",
    },
    list: (input) => (input.open.includes(EDITOR_TAB_ID) ? [editorTab] : []),
    closed: (): ClosedPanelTab => ({ title: runtime.t("editor.title"), icon: "pencil-line" }),
    render: (props) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StoryChapterEditorPanel session={props.session} />
        </Suspense>
      </StoryRuntimeContext.Provider>
    ),
  })

  // 2c. Wide dockable Visual Floor & Branch DAG Tree side panel.
  ctx.add(BuiltinPanel, {
    id: BRANCH_DAG_TAB_ID,
    region: "side",
    width: 860,
    mobile: {
      get title() {
        return runtime.t("branchDag.panelTitle")
      },
      order: 17,
      kind: "menu",
      icon: "branch",
    },
    list: (input) => (input.open.includes(BRANCH_DAG_TAB_ID) ? [branchDagTab] : []),
    closed: (): ClosedPanelTab => ({ title: runtime.t("branchDag.panelTitle"), icon: "branch" }),
    render: (props) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StoryBranchDagPanel session={props.session} />
        </Suspense>
      </StoryRuntimeContext.Provider>
    ),
  })

  // 3. Side panel launcher menu items.
  ctx.add(MenuItem, (): MenuItem | undefined => {
    const session = ctx.sessions.current()

    if (!session) return undefined

    return {
      menu: "session.panel",
      id: WORKBENCH_TAB_ID,
      title: runtime.t("workbench.title"),
      icon: "file-document",
      keybind: `${ctx.id}.workbench`,
      opened: ctx.layout.state(workbenchKey(), session) !== "closed",
      order: 5,
      run: () => ctx.layout.open(workbenchKey(), session, { tab: "select" }),
    }
  })

  ctx.add(MenuItem, (): MenuItem | undefined => {
    const session = ctx.sessions.current()

    if (!session) return undefined

    return {
      menu: "session.panel",
      id: EDITOR_TAB_ID,
      title: runtime.t("editor.title"),
      icon: "pencil-line",
      keybind: `${ctx.id}.editor`,
      opened: ctx.layout.state(editorKey(), session) !== "closed",
      order: 6,
      run: () => openEditorPanel(session),
    }
  })

  ctx.add(MenuItem, (): MenuItem | undefined => {
    const session = ctx.sessions.current()

    if (!session) return undefined

    return {
      menu: "session.panel",
      id: BRANCH_DAG_TAB_ID,
      title: runtime.t("branchDag.panelTitle"),
      icon: "branch",
      keybind: `${ctx.id}.branchDag`,
      opened: ctx.layout.state(branchDagKey(), session) !== "closed",
      order: 7,
      run: () => openBranchDagPanel(session),
    }
  })

  // 4. SettingsPage ("OpenTrope") in Settings sidebar.
  ctx.add(SettingsPage, {
    id: "opentrope",
    icon: "sliders",
    get title() {
      return runtime.t("settings.title")
    },
    get entries() {
      return [
        { id: "opentrope", title: runtime.t("settings.title"), keywords: "story writing novel tavern preset" },
        {
          id: "opentrope-locale",
          title: runtime.t("settings.locale.title"),
          description: runtime.t("settings.locale.description"),
          keywords: "language chinese english locale zh en",
        },
        {
          id: "opentrope-build-preset",
          title: runtime.t("settings.buildPreset.title"),
          description: runtime.t("settings.buildPreset.description"),
          keywords: "build preset off light full",
        },
        {
          id: "opentrope-settlement",
          title: runtime.t("settings.settlement.title"),
          description: runtime.t("settings.settlement.description"),
          keywords: "mvu variables settlement",
        },
        {
          id: "opentrope-subscription-logins",
          title: runtime.t("settings.subscriptionLogins.title"),
          description: runtime.t("settings.subscriptionLogins.description"),
          keywords: "subscription oauth login experimental copilot claude opencode go tos",
        },
        {
          id: "opentrope-html-sandbox-global",
          title: runtime.t("settings.sandbox.globalTitle"),
          description: runtime.t("settings.sandbox.globalDescription"),
          keywords: "tavern html iframe csp sandbox",
        },
        {
          id: "opentrope-hub",
          title: runtime.t("settings.openHub.title"),
          description: runtime.t("settings.openHub.description"),
          keywords: "hub provider proxy gateway slots",
        },
        {
          id: "opentrope-studio",
          title: runtime.t("settings.openStudio.title"),
          description: runtime.t("settings.openStudio.description"),
          keywords: "studio presets bindings regex style",
        },
      ]
    },
    render: () => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StorySettingsPage />
        </Suspense>
      </StoryRuntimeContext.Provider>
    ),
  })

  // 5. Slash commands & Command Palette entries (/hub, /opentrope-config, /studio, /presets, /wizard, /story).
  ctx.add(
    Command,
    (): Command => ({
      id: "hub",
      title: runtime.t("command.hub.title"),
      description: runtime.t("command.hub.description"),
      group: runtime.t("command.group"),
      section: "model",
      slash: { name: "hub" },
      featured: true,
      run: openHub,
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "opentrope-config",
      title: runtime.t("command.hubConfig.title"),
      description: runtime.t("command.hub.description"),
      group: runtime.t("command.group"),
      section: "model",
      slash: { name: "opentrope-config" },
      run: openHub,
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "studio",
      title: runtime.t("command.studio.title"),
      description: runtime.t("command.studio.description"),
      group: runtime.t("command.group"),
      section: "session",
      slash: { name: "studio" },
      featured: true,
      run: () => openStudio(),
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "presets",
      title: runtime.t("command.presets.title"),
      description: runtime.t("command.studio.description"),
      group: runtime.t("command.group"),
      section: "session",
      slash: { name: "presets" },
      run: () => openStudio(),
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "editor",
      title: runtime.t("command.editor.title"),
      description: runtime.t("command.editor.description"),
      group: runtime.t("command.group"),
      section: "navigation",
      bind: "mod+shift+e",
      slash: { name: "edit" },
      featured: true,
      enabled: !!ctx.sessions.current(),
      run: () => runtime.openChapterEditor(),
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "wizards",
      title: runtime.t("command.wizards.title"),
      description: runtime.t("command.wizards.description"),
      group: runtime.t("command.group"),
      section: "general",
      slash: { name: "wizard" },
      run: () => openWizards("init"),
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "workbench",
      title: runtime.t("command.workbench.title"),
      description: runtime.t("command.workbench.description"),
      group: runtime.t("command.group"),
      section: "navigation",
      bind: "mod+shift+o",
      slash: { name: "story" },
      enabled: !!ctx.sessions.current(),
      run: () => toggleWorkbench(),
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "branchDag",
      title: runtime.t("branchDag.command.title"),
      description: runtime.t("branchDag.command.description"),
      group: runtime.t("command.group"),
      section: "navigation",
      slash: { name: "branches" },
      featured: true,
      enabled: !!ctx.sessions.current(),
      run: () => runtime.openBranchDag(),
    }),
  )

  // 6. Opt-in strict-CSP <iframe sandbox> renderer for Tavern HTML fenced code blocks.
  ctx.add(CodeBlock, {
    languages: ["html", "tavern-html", "st-html"],
    render: (props) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <TavernHtmlSandbox html={props.code} session={props.session} />
      </StoryRuntimeContext.Provider>
    ),
  })
}

export default setup
