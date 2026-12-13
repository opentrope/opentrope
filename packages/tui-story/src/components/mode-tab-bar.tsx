/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// 3-Mode Tab Bar (plan / write / tavern) displaying active mode, 正文/ read-only lock badge,
// tavern active branch indicator, and (provider, model) -> preset routing indicator.

import { For, Show, createEffect, createMemo } from "solid-js"
import { TextAttributes, type RGBA } from "@opentui/core"
import { getLocalizedModeCopy, tr } from "../i18n"
import { PRIMARY_MODE_ORDER, type ModeController } from "../mode-controller"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { PrimaryMode, StoryLocale } from "../types"

export interface ModeTabBarProps {
  readonly controller: ModeController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly locale?: StoryLocale
  readonly onOpenWorkbench?: () => void
  readonly onToggleSidebar?: () => void
}

function accentForMode(mode: PrimaryMode, palette: StoryThemePalette): RGBA {
  if (mode === "plan") return palette.accentPlan
  if (mode === "write") return palette.accentWrite
  return palette.accentTavern
}

export function ModeTabBar(props: ModeTabBarProps) {
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const currentMode = () => props.controller.mode()
  const currentPolicy = () => getLocalizedModeCopy(currentMode(), locale())

  return (
    <box
      id="opentrope-mode-tab-bar"
      flexDirection="column"
      backgroundColor={palette().bgSurface}
      paddingLeft={1}
      paddingRight={1}
      gap={0}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <box flexDirection="row" gap={1} flexShrink={0}>
          <For each={PRIMARY_MODE_ORDER}>
            {(mode, index) => {
              const active = () => currentMode() === mode
              const policy = () => getLocalizedModeCopy(mode, locale())
              const accent = () => accentForMode(mode, palette())
              return (
                <box
                  id={`opentrope-mode-tab-${mode}`}
                  backgroundColor={active() ? accent() : palette().bgBadge}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => props.controller.setMode(mode)}
                >
                  <text
                    fg={active() ? palette().textInverted : palette().textMuted}
                    attributes={active() ? TextAttributes.BOLD : 0}
                    wrapMode="none"
                  >
                    {`${index() + 1}:${policy().shortLabel}`}
                    {props.compact || policy().label.toLowerCase() === policy().shortLabel ? "" : ` ${policy().label}`}
                  </text>
                </box>
              )
            }}
          </For>
        </box>

        <box flexDirection="row" gap={1} flexShrink={1} minWidth={0}>
          <Show when={currentPolicy().lockBadge}>
            {(badge) => (
              <box
                id="opentrope-plan-lock-badge"
                backgroundColor={palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                flexShrink={0}
              >
                <text fg={palette().badgeLock} attributes={TextAttributes.BOLD} wrapMode="none">
                  {badge()}
                </text>
              </box>
            )}
          </Show>

          <Show when={currentMode() === "tavern"}>
            <box
              id="opentrope-tavern-branch-badge"
              backgroundColor={palette().bgBadge}
              paddingLeft={1}
              paddingRight={1}
              flexShrink={0}
            >
              <text fg={palette().accentTavern} attributes={TextAttributes.BOLD} wrapMode="none">
                {`⎇ ${props.controller.activeBranchName() || "trial"}`}
              </text>
            </box>
          </Show>

          <box id="opentrope-preset-indicator" flexShrink={1} minWidth={0}>
            <text fg={palette().accentInfo} wrapMode="none">
              {props.controller.presetIndicator()}
            </text>
          </box>

          <Show when={props.onOpenWorkbench}>
            {(openFn) => (
              <box
                id="opentrope-open-workbench-btn"
                backgroundColor={palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                flexShrink={0}
                onMouseUp={() => openFn()()}
              >
                <text fg={palette().textPrimary} wrapMode="none">
                  {tr(locale(), "[Workbench]", "[工作台]")}
                </text>
              </box>
            )}
          </Show>
        </box>
      </box>

      <Show when={!props.compact}>
        <box flexDirection="row" justifyContent="space-between" gap={1}>
          <text fg={palette().textMuted} wrapMode="none">
            {currentPolicy().description}
          </text>
          <Show when={props.onToggleSidebar}>
            {(toggleFn) => (
              <text fg={palette().textMuted} wrapMode="none" onMouseUp={() => toggleFn()()}>
                {tr(locale(), "[Sidebar]", "[侧栏开关]")}
              </text>
            )}
          </Show>
        </box>
      </Show>
    </box>
  )
}
