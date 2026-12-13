/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Composable Story Sidebar & Full Story Workbench containers integrating all panels.

import { For, Match, Show, Switch, createMemo, createSignal } from "solid-js"
import { TextAttributes } from "@opentui/core"
import type { FloorBranchController } from "../floor-branch-model"
import type { ModeController } from "../mode-controller"
import type { OutlineTreeController } from "../outline-tree"
import type { SwitchPanelController } from "../switch-panel-model"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { StoryPanelTab, StorySyncStatus } from "../types"
import type { VariablePanelController } from "../variable-panel-model"
import { FloorBranchPanel } from "./floor-branch-panel"
import { ModeTabBar } from "./mode-tab-bar"
import { OutlineTreePanel } from "./outline-tree-panel"
import { SwitchPanel } from "./switch-panel"
import { VariablePanel } from "./variable-panel"

const WORKBENCH_TABS: ReadonlyArray<{ readonly id: StoryPanelTab; readonly label: string; readonly short: string }> = [
  { id: "variables", label: "动态变量", short: "变量" },
  { id: "outline", label: "大纲章节", short: "大纲" },
  { id: "branches", label: "楼层分支", short: "分支" },
  { id: "switches", label: "预设开关", short: "开关" },
]

export interface StoryPanelsBundle {
  readonly mode: ModeController
  readonly variables: VariablePanelController
  readonly outline: OutlineTreeController
  readonly branches: FloorBranchController
  readonly switches?: SwitchPanelController
  readonly syncStatus?: () => StorySyncStatus
  readonly syncError?: () => string | null
}

function formatSyncBadge(status: StorySyncStatus): { readonly label: string; readonly tone: "ok" | "warn" | "muted" } {
  switch (status) {
    case "connected":
      return { label: "● 实时同步", tone: "ok" }
    case "connecting":
      return { label: "◌ 连接中", tone: "warn" }
    case "reconnecting":
      return { label: "◌ 重连中", tone: "warn" }
    case "offline":
      return { label: "○ 离线快照", tone: "muted" }
    default:
      return { label: "", tone: "muted" }
  }
}

export interface StorySidebarProps {
  readonly bundle: StoryPanelsBundle
  readonly activeTab?: StoryPanelTab
  readonly onTabChange?: (tab: StoryPanelTab) => void
  readonly onExpandWorkbench?: (tab: StoryPanelTab) => void
  readonly onOpenStudio?: () => void
  readonly theme?: Partial<StoryThemePalette>
}

/**
 * Compact story sidebar panel tailored for OpenCode/OpenTrope `sidebar.content`.
 */
export function StorySidebar(props: StorySidebarProps) {
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const [localTab, setLocalTab] = createSignal<StoryPanelTab>(props.activeTab ?? "variables")
  const activeTab = () => props.activeTab ?? localTab()
  const syncBadge = createMemo(() => {
    const status = props.bundle.syncStatus?.()
    if (!status) return undefined
    const badge = formatSyncBadge(status)
    return badge.label ? badge : undefined
  })

  const selectTab = (tab: StoryPanelTab) => {
    setLocalTab(tab)
    props.onTabChange?.(tab)
  }

  return (
    <box id="opentrope-story-sidebar" flexDirection="column" gap={1}>
      <box flexDirection="row" justifyContent="space-between" gap={1}>
        <box flexDirection="row" gap={1}>
          <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
            OpenTrope 创作面板
          </text>
          <Show when={syncBadge()}>
            {(badge) => (
              <text
                id="opentrope-sidebar-sync-badge"
                fg={
                  badge().tone === "ok"
                    ? palette().diffAdded
                    : badge().tone === "warn"
                      ? palette().badgeWarn
                      : palette().textMuted
                }
                wrapMode="none"
              >
                {badge().label}
              </text>
            )}
          </Show>
        </box>
        <Show when={props.onExpandWorkbench}>
          {(expand) => (
            <box onMouseUp={() => expand()(activeTab())}>
              <text fg={palette().accentInfo} wrapMode="none">
                [展开]
              </text>
            </box>
          )}
        </Show>
      </box>

      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={WORKBENCH_TABS}>
          {(tab) => {
            const active = () => activeTab() === tab.id
            return (
              <box
                id={`opentrope-sidebar-tab-${tab.id}`}
                backgroundColor={active() ? palette().accentPlan : palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => selectTab(tab.id)}
              >
                <text
                  fg={active() ? palette().textInverted : palette().textMuted}
                  attributes={active() ? TextAttributes.BOLD : 0}
                  wrapMode="none"
                >
                  {tab.short}
                </text>
              </box>
            )
          }}
        </For>
      </box>

      <Switch>
        <Match when={activeTab() === "variables"}>
          <VariablePanel controller={props.bundle.variables} theme={props.theme} compact maxRows={14} />
        </Match>
        <Match when={activeTab() === "outline"}>
          <OutlineTreePanel controller={props.bundle.outline} theme={props.theme} compact maxRows={16} />
        </Match>
        <Match when={activeTab() === "branches"}>
          <FloorBranchPanel controller={props.bundle.branches} theme={props.theme} compact maxFloors={6} />
        </Match>
        <Match when={activeTab() === "switches"}>
          <Show
            when={props.bundle.switches}
            fallback={<text fg={palette().textMuted}>当前项目尚未挂载酒馆预设与世界书</text>}
          >
            {(sw) => <SwitchPanel controller={sw()} theme={props.theme} compact onOpenStudio={props.onOpenStudio} />}
          </Show>
        </Match>
      </Switch>
    </box>
  )
}

export interface StoryWorkbenchProps {
  readonly bundle: StoryPanelsBundle
  readonly activeTab?: StoryPanelTab
  readonly onTabChange?: (tab: StoryPanelTab) => void
  readonly onClose?: () => void
  readonly onToggleFullscreen?: () => void
  readonly onOpenStudio?: () => void
  readonly theme?: Partial<StoryThemePalette>
}

/**
 * Full-featured interactive Story Workbench panel for split or fullscreen TUI panes.
 */
export function StoryWorkbench(props: StoryWorkbenchProps) {
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const [localTab, setLocalTab] = createSignal<StoryPanelTab>(props.activeTab ?? "variables")
  const activeTab = () => props.activeTab ?? localTab()
  const syncBadge = createMemo(() => {
    const status = props.bundle.syncStatus?.()
    if (!status) return undefined
    const badge = formatSyncBadge(status)
    return badge.label ? badge : undefined
  })

  const selectTab = (tab: StoryPanelTab) => {
    setLocalTab(tab)
    props.onTabChange?.(tab)
  }

  return (
    <box
      id="opentrope-story-workbench"
      flexDirection="column"
      flexGrow={1}
      minHeight={0}
      backgroundColor={palette().bgBase}
      paddingTop={1}
      paddingBottom={1}
      paddingLeft={2}
      paddingRight={2}
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1}>
        <box flexDirection="row" gap={1}>
          <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
            OpenTrope 写作工作台
          </text>
          <Show when={syncBadge()}>
            {(badge) => (
              <text
                id="opentrope-workbench-sync-badge"
                fg={
                  badge().tone === "ok"
                    ? palette().diffAdded
                    : badge().tone === "warn"
                      ? palette().badgeWarn
                      : palette().textMuted
                }
                wrapMode="none"
              >
                {badge().label}
              </text>
            )}
          </Show>
        </box>
        <box flexDirection="row" gap={1}>
          <Show when={props.onToggleFullscreen}>
            {(toggleFs) => (
              <box onMouseUp={() => toggleFs()()}>
                <text fg={palette().accentInfo} wrapMode="none">
                  [全屏]
                </text>
              </box>
            )}
          </Show>
          <Show when={props.onClose}>
            {(closeFn) => (
              <box onMouseUp={() => closeFn()()}>
                <text fg={palette().textMuted} wrapMode="none">
                  [关闭 ✕]
                </text>
              </box>
            )}
          </Show>
        </box>
      </box>

      <ModeTabBar controller={props.bundle.mode} theme={props.theme} />

      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={WORKBENCH_TABS}>
          {(tab, idx) => {
            const active = () => activeTab() === tab.id
            return (
              <box
                id={`opentrope-workbench-tab-${tab.id}`}
                backgroundColor={active() ? palette().accentPlan : palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => selectTab(tab.id)}
              >
                <text
                  fg={active() ? palette().textInverted : palette().textMuted}
                  attributes={active() ? TextAttributes.BOLD : 0}
                  wrapMode="none"
                >
                  {`[${idx() + 1}] ${tab.label}`}
                </text>
              </box>
            )
          }}
        </For>
      </box>

      <scrollbox flexGrow={1} minHeight={0}>
        <Switch>
          <Match when={activeTab() === "variables"}>
            <VariablePanel controller={props.bundle.variables} theme={props.theme} />
          </Match>
          <Match when={activeTab() === "outline"}>
            <OutlineTreePanel controller={props.bundle.outline} theme={props.theme} />
          </Match>
          <Match when={activeTab() === "branches"}>
            <FloorBranchPanel controller={props.bundle.branches} theme={props.theme} />
          </Match>
          <Match when={activeTab() === "switches"}>
            <Show
              when={props.bundle.switches}
              fallback={<text fg={palette().textMuted}>当前项目尚未加载预设或世界书配置</text>}
            >
              {(sw) => <SwitchPanel controller={sw()} theme={props.theme} onOpenStudio={props.onOpenStudio} />}
            </Show>
          </Match>
        </Switch>
      </scrollbox>
    </box>
  )
}
