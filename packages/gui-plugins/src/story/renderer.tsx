import { lazy, onCleanup, Suspense } from "solid-js"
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
import { createStoryRuntime, StoryRuntimeContext, type StoryWizardTab } from "./runtime"
import styles from "./story.css?inline"

const WORKBENCH_TAB_ID = "workbench"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const StoryHubDialog = lazy(() => import("./hub-dialog"))
  const StoryPresetStudioDialog = lazy(() => import("./preset-studio-dialog"))
  const StoryWizardsDialog = lazy(() => import("./wizards-dialog"))
  const StoryWorkbenchPanel = lazy(() => import("./workbench-panel"))
  const StorySettingsPage = lazy(() => import("./settings-page"))

  onCleanup(
    onIdle(() => {
      void StoryWorkbenchPanel.preload()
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

  const openStudio = () => {
    ctx.dialogs.open((dialog) => (
      <StoryRuntimeContext.Provider value={runtime}>
        <Suspense>
          <StoryPresetStudioDialog dialog={dialog} />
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

  const runtime = createStoryRuntime(ctx, {
    openHub,
    openStudio,
    openWizards,
    toggleWorkbench,
  })

  const workbenchKey = () => `${ctx.id}:${WORKBENCH_TAB_ID}`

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

  // 3. Side panel launcher menu item.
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

  // 5. Slash commands & Command Palette entries (/hub, /studio, /presets, /wizard, /story).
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
      id: "studio",
      title: runtime.t("command.studio.title"),
      description: runtime.t("command.studio.description"),
      group: runtime.t("command.group"),
      section: "session",
      slash: { name: "studio" },
      featured: true,
      run: openStudio,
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
      run: openStudio,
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
