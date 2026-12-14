/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Compact read-only Preset & Switches summary panel.
// All interactive editing of prompts, regex scripts, style guide sections, worldbook switches,
// and alternate greetings lives exclusively in PresetStudio.

import { Show, createEffect, createMemo } from "solid-js"
import { TextAttributes, type BoxRenderable } from "@opentui/core"
import { useKeyboard, useRenderer } from "@opentui/solid"
import { getOverlayProfileLabel, tr } from "../i18n"
import {
  consumeKeyEvent,
  hasCommandModifier,
  isKeyAlreadyHandled,
  shouldHandlePanelKeyboard,
} from "../keyboard"
import type { SwitchPanelController } from "../switch-panel-model"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { OverlayProfile, StoryLocale } from "../types"

export interface SwitchPanelProps {
  readonly controller: SwitchPanelController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly locale?: StoryLocale
  readonly focused?: boolean
  readonly keyboardEnabled?: boolean
  readonly onOpenStudio?: () => void
}

export function SwitchPanel(props: SwitchPanelProps) {
  const renderer = useRenderer()
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const stats = () => props.controller.stats()

  const activeGreeting = createMemo(() => {
    const list = props.controller.greetings()
    if (list.length === 0) return undefined
    const idx = Math.max(0, Math.min(props.controller.selectedGreetingIndex(), list.length - 1))
    return {
      item: list[idx],
      index: idx,
      total: list.length,
    }
  })

  const modeAccent = (mode: OverlayProfile) => {
    if (mode === "tavern") return palette().accentTavern
    if (mode === "write") return palette().accentWrite
    if (mode === "plan") return palette().accentPlan
    return palette().accentInfo
  }

  const triggerOpenStudio = () => {
    if (props.onOpenStudio) {
      props.onOpenStudio()
      return
    }
    props.controller.openStudio()
  }

  let containerBox: BoxRenderable | undefined

  useKeyboard((evt) => {
    if (isKeyAlreadyHandled(evt) || hasCommandModifier(evt)) return
    const allowed = shouldHandlePanelKeyboard({
      container: containerBox,
      currentFocused: renderer.currentFocusedRenderable,
      explicitEnabled: props.keyboardEnabled ?? props.focused,
    })
    if (!allowed) return

    const key = evt.name.toLowerCase()
    if (key === "return" || key === "enter" || key === "o") {
      consumeKeyEvent(evt)
      triggerOpenStudio()
    }
  })

  return (
    <box
      id="opentrope-switch-panel"
      ref={(node: BoxRenderable) => {
        containerBox = node
      }}
      flexDirection="column"
      gap={1}
    >
      {/* Header: Active Preset & Overlay Mode */}
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
          {`${tr(locale(), "Preset Summary", "预设摘要")} · ${props.controller.preset().name}`}
        </text>
        <box flexDirection="row" gap={1}>
          <box
            id="opentrope-switch-mode-badge"
            backgroundColor={modeAccent(props.controller.activeOverlayMode())}
            paddingLeft={1}
            paddingRight={1}
          >
            <text fg={palette().textInverted} attributes={TextAttributes.BOLD} wrapMode="none">
              {getOverlayProfileLabel(props.controller.activeOverlayMode(), locale())}
            </text>
          </box>
          <Show when={props.controller.hasGlobalDefault()}>
            <text fg={palette().diffAdded} wrapMode="none">
              {tr(locale(), "[Global Default]", "[全局默认]")}
            </text>
          </Show>
        </box>
      </box>

      {/* Async Action Status Banner */}
      <Show when={props.controller.busyAction() || props.controller.actionError()}>
        <box
          id="opentrope-switch-action-status"
          backgroundColor={palette().bgSurface}
          paddingLeft={1}
          paddingRight={1}
        >
          <Show
            when={props.controller.busyAction()}
            fallback={
              <text fg={palette().diffRemoved} wrapMode="none">
                {`✕ ${props.controller.actionError()}`}
              </text>
            }
          >
            {(busy) => (
              <text fg={palette().accentInfo} wrapMode="none">
                {`⏳ ${busy()}`}
              </text>
            )}
          </Show>
        </box>
      </Show>

      {/* Compact Read-Only Counts Summary */}
      <box
        id="opentrope-switch-summary-card"
        flexDirection="column"
        gap={0}
        backgroundColor={palette().bgSurface}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={palette().textPrimary} wrapMode="none">
          {`${tr(locale(), "Prompts", "预设模块")}: ${stats().enabledPrompts}/${stats().totalPrompts}`}
          <Show when={stats().overriddenPrompts > 0}>
            <span style={{ fg: palette().diffModified }}>
              {tr(locale(), ` (${stats().overriddenPrompts} overridden)`, `（${stats().overriddenPrompts} 项覆写）`)}
            </span>
          </Show>
          <Show when={stats().autoDisabledInWrite > 0}>
            <span style={{ fg: palette().badgeLock }}>
              {tr(
                locale(),
                ` (${stats().autoDisabledInWrite} RP auto-muted)`,
                `（${stats().autoDisabledInWrite} 项写书屏蔽）`,
              )}
            </span>
          </Show>
        </text>
        <text fg={palette().textPrimary} wrapMode="none">
          {`${tr(locale(), "Regex Scripts", "正则脚本")}: ${stats().enabledRegex}/${stats().totalRegex}`}
          <Show when={stats().overriddenRegex > 0}>
            <span style={{ fg: palette().diffModified }}>
              {tr(locale(), ` (${stats().overriddenRegex} overridden)`, `（${stats().overriddenRegex} 项覆写）`)}
            </span>
          </Show>
        </text>
        <text fg={palette().textPrimary} wrapMode="none">
          {`${tr(locale(), "Worldbook Groups", "世界书开关组")}: ${stats().enabledWorldbookGroups}/${stats().totalWorldbookGroups}`}
        </text>
        <text fg={palette().textPrimary} wrapMode="none">
          {`${tr(locale(), "Style Guide", "文风指南")}: ${stats().enabledStyleSections}/${stats().totalStyleSections}`}
        </text>
      </box>

      {/* Active Greeting Summary */}
      <box
        id="opentrope-switch-greeting-summary"
        flexDirection="column"
        gap={0}
        backgroundColor={palette().bgSurface}
        paddingLeft={1}
        paddingRight={1}
      >
        <Show
          when={activeGreeting()}
          fallback={
            <text fg={palette().textMuted} wrapMode="none">
              {tr(locale(), "Active Greeting: None", "当前开场白：无")}
            </text>
          }
        >
          {(greeting) => (
            <>
              <text fg={palette().accentTavern} attributes={TextAttributes.BOLD} wrapMode="none">
                {`${tr(locale(), "Active Greeting", "当前开场白")} (${greeting().index + 1}/${greeting().total}): ${greeting().item.option.label}`}
              </text>
              <Show when={!props.compact}>
                <text fg={palette().textMuted} wrapMode="none">
                  {greeting().item.preview}
                </text>
              </Show>
            </>
          )}
        </Show>
      </box>

      {/* Prominent Preset Studio Action Button */}
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <box
          id="opentrope-open-preset-studio"
          backgroundColor={palette().accentInfo}
          paddingLeft={1}
          paddingRight={1}
          onMouseUp={triggerOpenStudio}
        >
          <text fg={palette().textInverted} attributes={TextAttributes.BOLD} wrapMode="none">
            {tr(locale(), "[Open Preset Studio]", "[打开预设工坊]")}
          </text>
        </box>
        <Show when={!props.compact}>
          <text fg={palette().textMuted} wrapMode="none">
            {tr(
              locale(),
              "Read-only summary · Enter / o to edit in Preset Studio",
              "只读摘要 · 按 Enter 或 o 进入预设工坊编辑",
            )}
          </text>
        </Show>
      </box>
    </box>
  )
}
