/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Composable Story Sidebar & Full Story Workbench containers integrating all panels
// with unified keyboard navigation (1-4, Tab/Shift+Tab, Esc) and synced mode selection.

import { For, Match, Show, Switch, createEffect, createMemo, createSignal } from "solid-js"
import { TextAttributes, type BoxRenderable } from "@opentui/core"
import { useKeyboard, useRenderer } from "@opentui/solid"
import type { FloorBranchController } from "../floor-branch-model"
import { getSyncBadgeCopy, tr } from "../i18n"
import {
  consumeKeyEvent,
  cycleIndex,
  digitKeyToIndex,
  hasCommandModifier,
  isKeyAlreadyHandled,
  shouldHandlePanelKeyboard,
} from "../keyboard"
import type { ModeController } from "../mode-controller"
import type { OutlineTreeController } from "../outline-tree"
import type { SwitchPanelController } from "../switch-panel-model"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { PrimaryMode, StoryLocale, StoryPanelTab, StorySyncStatus } from "../types"
import type { VariablePanelController } from "../variable-panel-model"
import { FloorBranchPanel } from "./floor-branch-panel"
import { ModeTabBar } from "./mode-tab-bar"
import { OutlineTreePanel } from "./outline-tree-panel"
import { SwitchPanel } from "./switch-panel"
import { VariablePanel } from "./variable-panel"

export const WORKBENCH_TAB_IDS: readonly StoryPanelTab[] = ["variables", "outline", "branches", "switches"]

function workbenchTabLabel(id: StoryPanelTab, locale: StoryLocale, short = false): string {
  switch (id) {
    case "variables":
      return short ? tr(locale, "Vars", "变量") : tr(locale, "Variables", "变量")
    case "outline":
      return short ? tr(locale, "Outline", "大纲") : tr(locale, "Outline", "大纲")
    case "branches":
      return short ? tr(locale, "Floors", "分支") : tr(locale, "Floors & Branches", "楼层与分支")
    case "switches":
      return short ? tr(locale, "Switches", "开关") : tr(locale, "Switches", "预设摘要")
  }
}

function hasActiveChildSubPrompt(tab: StoryPanelTab, bundle: StoryPanelsBundle): boolean {
  if (tab === "variables") return bundle.variables.editingPath() !== null
  if (tab === "branches") {
    return bundle.branches.pendingRollbackFloor() !== null || bundle.branches.pendingConversion() !== null
  }
  return false
}

export interface StoryPanelsBundle {
  readonly mode: ModeController
  readonly variables: VariablePanelController
  readonly outline: OutlineTreeController
  readonly branches: FloorBranchController
  readonly switches?: SwitchPanelController
  readonly syncStatus?: () => StorySyncStatus
  readonly syncError?: () => string | null
  readonly locale?: () => StoryLocale
}

export interface StorySidebarProps {
  readonly bundle: StoryPanelsBundle
  readonly activeTab?: StoryPanelTab
  readonly onTabChange?: (tab: StoryPanelTab) => void
  readonly onExpandWorkbench?: (tab: StoryPanelTab) => void
  readonly onOpenStudio?: () => void
  readonly theme?: Partial<StoryThemePalette>
  readonly locale?: StoryLocale
  readonly focused?: boolean
  readonly keyboardEnabled?: boolean
}

/**
 * Compact story sidebar panel tailored for OpenCode/OpenTrope `sidebar.content`.
 */
export function StorySidebar(props: StorySidebarProps) {
  const renderer = useRenderer()
  const locale = () => props.locale ?? props.bundle.locale?.() ?? "en"
  createEffect(() => {
    const l = locale()
    props.bundle.mode.setLocale(l)
    props.bundle.variables.setLocale(l)
    props.bundle.branches.setLocale(l)
    props.bundle.switches?.setLocale(l)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const [localTab, setLocalTab] = createSignal<StoryPanelTab>(props.activeTab ?? "variables")
  const activeTab = () => props.activeTab ?? localTab()
  const syncBadge = createMemo(() => {
    const status = props.bundle.syncStatus?.()
    if (!status || status === "idle") return undefined
    const badge = getSyncBadgeCopy(status, locale())
    return badge.label ? badge : undefined
  })

  let containerBox: BoxRenderable | undefined

  const selectTab = (tab: StoryPanelTab) => {
    setLocalTab(tab)
    props.onTabChange?.(tab)
  }

  useKeyboard((evt) => {
    if (isKeyAlreadyHandled(evt) || hasCommandModifier(evt)) return
    const allowed = shouldHandlePanelKeyboard({
      container: containerBox,
      currentFocused: renderer.currentFocusedRenderable,
      explicitEnabled: props.keyboardEnabled ?? props.focused,
    })
    if (!allowed) return
    if (hasActiveChildSubPrompt(activeTab(), props.bundle)) return

    const key = evt.name.toLowerCase()
    if (key === "tab") {
      consumeKeyEvent(evt)
      const idx = WORKBENCH_TAB_IDS.indexOf(activeTab())
      selectTab(WORKBENCH_TAB_IDS[cycleIndex(idx, WORKBENCH_TAB_IDS.length, evt.shift ? -1 : 1)])
      return
    }

    const digitIdx = digitKeyToIndex(evt, WORKBENCH_TAB_IDS.length)
    if (digitIdx >= 0) {
      consumeKeyEvent(evt)
      selectTab(WORKBENCH_TAB_IDS[digitIdx])
    }
  })

  return (
    <box
      id="opentrope-story-sidebar"
      ref={(node: BoxRenderable) => {
        containerBox = node
      }}
      focusable
      flexDirection="column"
      gap={1}
      onMouseDown={() => containerBox?.focus()}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1}>
        <box flexDirection="row" gap={1}>
          <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
            {tr(locale(), "OpenTrope Panel", "OpenTrope 创作面板")}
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
                {tr(locale(), "[Expand]", "[展开]")}
              </text>
            </box>
          )}
        </Show>
      </box>

      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={WORKBENCH_TAB_IDS}>
          {(tabId, idx) => {
            const active = () => activeTab() === tabId
            return (
              <box
                id={`opentrope-sidebar-tab-${tabId}`}
                backgroundColor={active() ? palette().accentPlan : palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => selectTab(tabId)}
              >
                <text
                  fg={active() ? palette().textInverted : palette().textMuted}
                  attributes={active() ? TextAttributes.BOLD : 0}
                  wrapMode="none"
                >
                  {`${idx() + 1}:${workbenchTabLabel(tabId, locale(), true)}`}
                </text>
              </box>
            )
          }}
        </For>
      </box>

      <Switch>
        <Match when={activeTab() === "variables"}>
          <VariablePanel
            controller={props.bundle.variables}
            theme={props.theme}
            compact
            maxRows={14}
            locale={locale()}
            focused={props.focused}
            keyboardEnabled={props.keyboardEnabled}
          />
        </Match>
        <Match when={activeTab() === "outline"}>
          <OutlineTreePanel
            controller={props.bundle.outline}
            theme={props.theme}
            compact
            maxRows={16}
            locale={locale()}
            focused={props.focused}
            keyboardEnabled={props.keyboardEnabled}
          />
        </Match>
        <Match when={activeTab() === "branches"}>
          <FloorBranchPanel
            controller={props.bundle.branches}
            theme={props.theme}
            compact
            maxFloors={6}
            locale={locale()}
            focused={props.focused}
            keyboardEnabled={props.keyboardEnabled}
          />
        </Match>
        <Match when={activeTab() === "switches"}>
          <Show
            when={props.bundle.switches}
            fallback={
              <text fg={palette().textMuted}>
                {tr(
                  locale(),
                  "No tavern preset or worldbook attached yet",
                  "当前项目尚未加载预设与世界书",
                )}
              </text>
            }
          >
            {(sw) => (
              <SwitchPanel
                controller={sw()}
                theme={props.theme}
                compact
                locale={locale()}
                focused={props.focused}
                keyboardEnabled={props.keyboardEnabled}
                onOpenStudio={props.onOpenStudio}
              />
            )}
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
  readonly onSelectMode?: (mode: PrimaryMode) => void
  readonly onClose?: () => void
  readonly onToggleFullscreen?: () => void
  readonly onOpenStudio?: () => void
  readonly theme?: Partial<StoryThemePalette>
  readonly locale?: StoryLocale
  readonly focused?: boolean
  readonly keyboardEnabled?: boolean
}

/**
 * Full-featured interactive Story Workbench panel for split or fullscreen TUI panes.
 */
export function StoryWorkbench(props: StoryWorkbenchProps) {
  const renderer = useRenderer()
  const locale = () => props.locale ?? props.bundle.locale?.() ?? "en"
  createEffect(() => {
    const l = locale()
    props.bundle.mode.setLocale(l)
    props.bundle.variables.setLocale(l)
    props.bundle.branches.setLocale(l)
    props.bundle.switches?.setLocale(l)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const [localTab, setLocalTab] = createSignal<StoryPanelTab>(props.activeTab ?? "variables")
  const activeTab = () => props.activeTab ?? localTab()
  const syncBadge = createMemo(() => {
    const status = props.bundle.syncStatus?.()
    if (!status || status === "idle") return undefined
    const badge = getSyncBadgeCopy(status, locale())
    return badge.label ? badge : undefined
  })

  let containerBox: BoxRenderable | undefined

  const selectTab = (tab: StoryPanelTab) => {
    setLocalTab(tab)
    props.onTabChange?.(tab)
  }

  useKeyboard((evt) => {
    if (isKeyAlreadyHandled(evt)) return
    const allowed = shouldHandlePanelKeyboard({
      container: containerBox,
      currentFocused: renderer.currentFocusedRenderable,
      explicitEnabled: props.keyboardEnabled ?? props.focused,
    })
    if (!allowed) return
    if (hasActiveChildSubPrompt(activeTab(), props.bundle)) return

    const key = evt.name.toLowerCase()
    if (key === "escape") {
      if (!props.onClose) return
      consumeKeyEvent(evt)
      props.onClose()
      return
    }

    if (hasCommandModifier(evt)) return

    if (key === "tab") {
      consumeKeyEvent(evt)
      const idx = WORKBENCH_TAB_IDS.indexOf(activeTab())
      selectTab(WORKBENCH_TAB_IDS[cycleIndex(idx, WORKBENCH_TAB_IDS.length, evt.shift ? -1 : 1)])
      return
    }

    const digitIdx = digitKeyToIndex(evt, WORKBENCH_TAB_IDS.length)
    if (digitIdx >= 0) {
      consumeKeyEvent(evt)
      selectTab(WORKBENCH_TAB_IDS[digitIdx])
    }
  })

  return (
    <box
      id="opentrope-story-workbench"
      ref={(node: BoxRenderable) => {
        containerBox = node
      }}
      focusable
      flexDirection="column"
      flexGrow={1}
      minHeight={0}
      backgroundColor={palette().bgBase}
      paddingTop={1}
      paddingBottom={1}
      paddingLeft={2}
      paddingRight={2}
      gap={1}
      onMouseDown={() => containerBox?.focus()}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1}>
        <box flexDirection="row" gap={1}>
          <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
            {tr(locale(), "OpenTrope Workbench", "OpenTrope 工作台")}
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
                  {tr(locale(), "[Fullscreen]", "[全屏]")}
                </text>
              </box>
            )}
          </Show>
          <Show when={props.onClose}>
            {(closeFn) => (
              <box onMouseUp={() => closeFn()()}>
                <text fg={palette().textMuted} wrapMode="none">
                  {tr(locale(), "[Close ✕]", "[关闭 ✕]")}
                </text>
              </box>
            )}
          </Show>
        </box>
      </box>

      <ModeTabBar
        controller={props.bundle.mode}
        onSelectMode={props.onSelectMode}
        theme={props.theme}
        locale={locale()}
      />

      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={WORKBENCH_TAB_IDS}>
          {(tabId, idx) => {
            const active = () => activeTab() === tabId
            return (
              <box
                id={`opentrope-workbench-tab-${tabId}`}
                backgroundColor={active() ? palette().accentPlan : palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => selectTab(tabId)}
              >
                <text
                  fg={active() ? palette().textInverted : palette().textMuted}
                  attributes={active() ? TextAttributes.BOLD : 0}
                  wrapMode="none"
                >
                  {`[${idx() + 1}] ${workbenchTabLabel(tabId, locale(), false)}`}
                </text>
              </box>
            )
          }}
        </For>
      </box>

      <scrollbox flexGrow={1} minHeight={0}>
        <Switch>
          <Match when={activeTab() === "variables"}>
            <VariablePanel
              controller={props.bundle.variables}
              theme={props.theme}
              locale={locale()}
              focused={props.focused}
              keyboardEnabled={props.keyboardEnabled}
            />
          </Match>
          <Match when={activeTab() === "outline"}>
            <OutlineTreePanel
              controller={props.bundle.outline}
              theme={props.theme}
              locale={locale()}
              focused={props.focused}
              keyboardEnabled={props.keyboardEnabled}
            />
          </Match>
          <Match when={activeTab() === "branches"}>
            <FloorBranchPanel
              controller={props.bundle.branches}
              theme={props.theme}
              locale={locale()}
              focused={props.focused}
              keyboardEnabled={props.keyboardEnabled}
            />
          </Match>
          <Match when={activeTab() === "switches"}>
            <Show
              when={props.bundle.switches}
              fallback={
                <text fg={palette().textMuted}>
                  {tr(
                    locale(),
                    "No preset or worldbook config loaded in this project",
                    "当前项目尚未加载预设或世界书配置",
                  )}
                </text>
              }
            >
              {(sw) => (
                <SwitchPanel
                  controller={sw()}
                  theme={props.theme}
                  locale={locale()}
                  focused={props.focused}
                  keyboardEnabled={props.keyboardEnabled}
                  onOpenStudio={props.onOpenStudio}
                />
              )}
            </Show>
          </Match>
        </Switch>
      </scrollbox>
    </box>
  )
}
