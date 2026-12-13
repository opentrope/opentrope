/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Fullscreen Preset Studio:
// - Preset selector across project & global presets
// - 4-mode non-destructive Overlays (plan / write / tavern / build)
// - Sub-tabs for Prompts, Regex Scripts, Worldbook Switches, and H2 Style Guide Sections
// - One-click Save as Global Default & Reset to Recommended Defaults

import { For, Match, Show, Switch, createEffect, createMemo } from "solid-js"
import { TextAttributes } from "@opentui/core"
import { getOverlayProfileLabel, tr } from "../i18n"
import {
  OVERLAY_PROFILE_ORDER,
  type PromptFilterMode,
  type SwitchPanelController,
  type SwitchSubTab,
} from "../switch-panel-model"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { OverlayProfile, StoryLocale } from "../types"

export interface PresetStudioProps {
  readonly controller: SwitchPanelController
  readonly theme?: Partial<StoryThemePalette>
  readonly locale?: StoryLocale
  readonly onClose?: () => void
}

const STUDIO_PROMPT_FILTER_IDS: readonly PromptFilterMode[] = ["all", "enabled", "overridden", "rp_conflict"]

function studioFilterLabel(id: PromptFilterMode, locale: StoryLocale): string {
  switch (id) {
    case "all":
      return tr(locale, "All", "全部")
    case "enabled":
      return tr(locale, "Enabled", "已启用")
    case "overridden":
      return tr(locale, "Overridden", "已覆盖")
    case "rp_conflict":
      return tr(locale, "RP Conflict", "RP冲突")
  }
}

export function PresetStudio(props: PresetStudioProps) {
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const stats = () => props.controller.stats()

  const modeAccent = (mode: OverlayProfile) => {
    if (mode === "tavern") return palette().accentTavern
    if (mode === "write") return palette().accentWrite
    if (mode === "plan") return palette().accentPlan
    return palette().accentInfo
  }

  const subTabs = createMemo<ReadonlyArray<{ readonly id: SwitchSubTab; readonly label: string }>>(() => [
    {
      id: "prompts",
      label: `${tr(locale(), "Prompts", "预设模块")} (${stats().enabledPrompts}/${stats().totalPrompts})`,
    },
    {
      id: "regex",
      label: `${tr(locale(), "Regex", "正则")} (${stats().enabledRegex}/${stats().totalRegex})`,
    },
    {
      id: "style",
      label: `${tr(locale(), "Style Guide", "文风指南")} (${stats().enabledStyleSections}/${stats().totalStyleSections})`,
    },
    {
      id: "worldbook",
      label: tr(locale(), "Worldbook & Greetings", "世界书与开场白"),
    },
  ])

  return (
    <box
      id="opentrope-preset-studio"
      flexDirection="column"
      backgroundColor={palette().bgBase}
      borderColor={palette().border}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      gap={1}
    >
      {/* Top Bar */}
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <box flexDirection="row" gap={1}>
          <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
            {`${tr(locale(), "Preset Studio", "预设工坊")} · ${props.controller.preset().name}`}
          </text>
          <Show when={props.controller.hasGlobalDefault()}>
            <text fg={palette().diffAdded} wrapMode="none">
              {tr(locale(), "[Global Default Active]", "[已启用全局默认]")}
            </text>
          </Show>
        </box>
        <box flexDirection="row" gap={1}>
          <box
            id="opentrope-studio-save-global"
            backgroundColor={palette().accentWrite}
            paddingLeft={1}
            paddingRight={1}
            onMouseUp={() => props.controller.saveAsGlobalDefault()}
          >
            <text fg={palette().textInverted} attributes={TextAttributes.BOLD} wrapMode="none">
              {tr(locale(), "[Save as Global Default]", "[设为全局默认]")}
            </text>
          </box>
          <box
            id="opentrope-studio-reset"
            backgroundColor={palette().bgBadge}
            paddingLeft={1}
            paddingRight={1}
            onMouseUp={() => props.controller.resetModeOverlay()}
          >
            <text fg={palette().badgeLock} wrapMode="none">
              {tr(locale(), "[Reset Defaults]", "[重置本档]")}
            </text>
          </box>
          <Show when={props.onClose}>
            {(closeFn) => (
              <box
                id="opentrope-studio-close"
                backgroundColor={palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => closeFn()()}
              >
                <text fg={palette().textMuted} wrapMode="none">
                  {tr(locale(), "[Close]", "[关闭]")}
                </text>
              </box>
            )}
          </Show>
        </box>
      </box>

      {/* Preset Picker Strip */}
      <Show when={props.controller.availablePresets().length > 1}>
        <box id="opentrope-studio-preset-picker" flexDirection="row" gap={1} flexWrap="wrap">
          <text fg={palette().textMuted} wrapMode="none">
            {tr(locale(), "Presets:", "预设列表:")}
          </text>
          <For each={props.controller.availablePresets()}>
            {(presetFile) => {
              const active = () => props.controller.preset().id === presetFile.id
              return (
                <box
                  id={`opentrope-studio-preset-${presetFile.id}`}
                  backgroundColor={active() ? palette().bgSelected : palette().bgBadge}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => props.controller.selectPreset(presetFile.id)}
                >
                  <text fg={active() ? palette().textPrimary : palette().textMuted} wrapMode="none">
                    {`${presetFile.name} (${
                      presetFile.scope === "global"
                        ? tr(locale(), "global", "全局")
                        : tr(locale(), "project", "项目")
                    })`}
                  </text>
                </box>
              )
            }}
          </For>
        </box>
      </Show>

      {/* 4-Mode Overlay Selector */}
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <box flexDirection="row" gap={1}>
          <For each={OVERLAY_PROFILE_ORDER}>
            {(mode) => {
              const active = () => props.controller.activeOverlayMode() === mode
              return (
                <box
                  id={`opentrope-studio-mode-${mode}`}
                  backgroundColor={active() ? modeAccent(mode) : palette().bgBadge}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => props.controller.setActiveOverlayMode(mode)}
                >
                  <text
                    fg={active() ? palette().textInverted : palette().textMuted}
                    attributes={active() ? TextAttributes.BOLD : 0}
                    wrapMode="none"
                  >
                    {getOverlayProfileLabel(mode, locale())}
                  </text>
                </box>
              )
            }}
          </For>
        </box>
        <text fg={palette().textMuted} wrapMode="none">
          {tr(locale(), "Source preset JSON stays read-only", "原始预设 JSON 保持只读无损")}
        </text>
      </box>

      {/* Sub-tabs */}
      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={subTabs()}>
          {(tab) => {
            const active = () => props.controller.subTab() === tab.id
            return (
              <box
                id={`opentrope-studio-tab-${tab.id}`}
                backgroundColor={active() ? palette().accentPlan : palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => props.controller.setSubTab(tab.id)}
              >
                <text
                  fg={active() ? palette().textInverted : palette().textMuted}
                  attributes={active() ? TextAttributes.BOLD : 0}
                  wrapMode="none"
                >
                  {tab.label}
                </text>
              </box>
            )
          }}
        </For>
      </box>

      <Show when={props.controller.busyAction() || props.controller.actionError()}>
        <box backgroundColor={palette().bgSurface} paddingLeft={1} paddingRight={1}>
          <Show
            when={props.controller.busyAction()}
            fallback={
              <text fg={palette().diffRemoved} wrapMode="none">
                {`${props.controller.actionError()}`}
              </text>
            }
          >
            {(busy) => (
              <text fg={palette().accentInfo} wrapMode="none">
                {busy()}
              </text>
            )}
          </Show>
        </box>
      </Show>

      {/* Content Area */}
      <scrollbox flexGrow={1} minHeight={0}>
        <Switch>
          <Match when={props.controller.subTab() === "prompts"}>
            <box flexDirection="column" gap={1}>
              <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
                <box flexDirection="row" gap={1}>
                  <For each={STUDIO_PROMPT_FILTER_IDS}>
                    {(fId) => {
                      const active = () => props.controller.promptFilterMode() === fId
                      return (
                        <box
                          id={`opentrope-studio-filter-${fId}`}
                          backgroundColor={active() ? palette().bgSelected : palette().bgBadge}
                          paddingLeft={1}
                          paddingRight={1}
                          onMouseUp={() => props.controller.setPromptFilterMode(fId)}
                        >
                          <text fg={active() ? palette().textPrimary : palette().textMuted} wrapMode="none">
                            {studioFilterLabel(fId, locale())}
                          </text>
                        </box>
                      )
                    }}
                  </For>
                </box>
                <box flexDirection="row" gap={1}>
                  <box onMouseUp={() => props.controller.prevPage()}>
                    <text fg={palette().accentInfo} wrapMode="none">
                      {tr(locale(), "< Prev", "< 上一页")}
                    </text>
                  </box>
                  <text fg={palette().textMuted} wrapMode="none">
                    {tr(
                      locale(),
                      `Page ${props.controller.pageIndex() + 1}/${props.controller.totalPages()}`,
                      `第 ${props.controller.pageIndex() + 1}/${props.controller.totalPages()} 页`,
                    )}
                  </text>
                  <box onMouseUp={() => props.controller.nextPage()}>
                    <text fg={palette().accentInfo} wrapMode="none">
                      {tr(locale(), "Next >", "下一页 >")}
                    </text>
                  </box>
                </box>
              </box>

              <For each={props.controller.pagedPromptRows()}>
                {(row) => (
                  <box
                    id={`opentrope-studio-prompt-${row.block.identifier}`}
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    onMouseUp={() => props.controller.togglePrompt(row.block.identifier)}
                  >
                    <text fg={row.effectiveEnabled ? palette().textPrimary : palette().textMuted} wrapMode="none">
                      {`${row.effectiveEnabled ? "[x]" : "[ ]"} ${row.block.name}`}
                      <Show when={row.hasOverride}>
                        <span style={{ fg: palette().diffModified }}>
                          {tr(locale(), " [override]", " [已覆盖]")}
                        </span>
                      </Show>
                      <Show when={row.autoDisabledInWrite && !row.effectiveEnabled}>
                        <span style={{ fg: palette().badgeLock }}>
                          {tr(locale(), " [RP suppressed]", " [写书屏蔽]")}
                        </span>
                      </Show>
                    </text>
                    <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                      {row.category}
                    </text>
                  </box>
                )}
              </For>
            </box>
          </Match>

          <Match when={props.controller.subTab() === "regex"}>
            <box flexDirection="column" gap={0}>
              <For each={props.controller.regexRows()}>
                {(row) => (
                  <box
                    id={`opentrope-studio-regex-${row.script.id}`}
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    onMouseUp={() => props.controller.toggleRegex(row.script.id)}
                  >
                    <text fg={row.effectiveEnabled ? palette().textPrimary : palette().textMuted} wrapMode="none">
                      {`${row.effectiveEnabled ? "[x]" : "[ ]"} ${row.script.scriptName}`}
                    </text>
                    <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                      {row.script.findRegex.slice(0, 32)}
                    </text>
                  </box>
                )}
              </For>
            </box>
          </Match>

          <Match when={props.controller.subTab() === "style"}>
            <Show
              when={props.controller.styleSections().length > 0}
              fallback={
                <text fg={palette().textMuted}>
                  {tr(locale(), "No style guide sections found", "未找到文风指南章节 (设定/文风.md)")}
                </text>
              }
            >
              <box flexDirection="column" gap={0}>
                <For each={props.controller.styleSections()}>
                  {(section) => (
                    <box
                      id={`opentrope-studio-style-${section.id}`}
                      flexDirection="row"
                      justifyContent="space-between"
                      gap={1}
                      onMouseUp={() => props.controller.toggleStyleSection(section.id)}
                    >
                      <text fg={section.enabled ? palette().textPrimary : palette().textMuted} wrapMode="none">
                        {`${section.enabled ? "[x]" : "[ ]"} ${section.heading}`}
                      </text>
                      <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                        {section.id}
                      </text>
                    </box>
                  )}
                </For>
              </box>
            </Show>
          </Match>

          <Match when={props.controller.subTab() === "worldbook"}>
            <box flexDirection="column" gap={1}>
              <For each={props.controller.worldbookGroups()}>
                {(group) => (
                  <box flexDirection="column" gap={0} backgroundColor={palette().bgSurface} paddingLeft={1} paddingRight={1}>
                    <text fg={palette().accentPlan} attributes={TextAttributes.BOLD} wrapMode="none">
                      {group.name}
                    </text>
                    <For each={group.options}>
                      {(opt) => (
                        <box
                          id={`opentrope-studio-wb-${group.id}-${String(opt.uid)}`}
                          onMouseUp={() => props.controller.toggleWorldbookOption(group.id, opt.uid)}
                        >
                          <text fg={opt.enabled ? palette().accentWrite : palette().textMuted} wrapMode="none">
                            {group.kind === "exclusive"
                              ? `${opt.enabled ? "(●)" : "(○)"} ${opt.label}`
                              : `${opt.enabled ? "[x]" : "[ ]"} ${opt.label}`}
                          </text>
                        </box>
                      )}
                    </For>
                  </box>
                )}
              </For>
            </box>
          </Match>
        </Switch>
      </scrollbox>
    </box>
  )
}
