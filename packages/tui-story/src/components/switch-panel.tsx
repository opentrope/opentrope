/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Preset & Worldbook Switch Panel:
// - Interactive toggle list for 100+ Preset prompt blocks & regex scripts
// - Non-destructive tavern / write Overlays (original Preset JSON stays immutable)
// - Worldbook route/style exclusive & multi-select switch groups
// - alternate_greetings selector with Chapter 1 outline seed trigger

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

export interface SwitchPanelProps {
  readonly controller: SwitchPanelController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly locale?: StoryLocale
  readonly onOpenStudio?: () => void
}

const PROMPT_FILTER_IDS: readonly PromptFilterMode[] = ["all", "enabled", "overridden", "rp_conflict"]

function promptFilterLabel(id: PromptFilterMode, locale: StoryLocale): string {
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

export function SwitchPanel(props: SwitchPanelProps) {
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const stats = () => props.controller.stats()

  const subTabs = createMemo<ReadonlyArray<{ readonly id: SwitchSubTab; readonly label: string }>>(() => [
    {
      id: "prompts",
      label: `${tr(locale(), "Prompts", "预设模块")}(${stats().enabledPrompts}/${stats().totalPrompts})`,
    },
    {
      id: "regex",
      label: `${tr(locale(), "Regex", "正则")}(${stats().enabledRegex}/${stats().totalRegex})`,
    },
    {
      id: "style",
      label: `${tr(locale(), "Style", "文风")}(${stats().enabledStyleSections}/${stats().totalStyleSections})`,
    },
    {
      id: "worldbook",
      label: tr(locale(), "Worldbook/Greetings", "世界书/开场白"),
    },
  ])

  const modeAccent = (mode: OverlayProfile) => {
    if (mode === "tavern") return palette().accentTavern
    if (mode === "write") return palette().accentWrite
    if (mode === "plan") return palette().accentPlan
    return palette().accentInfo
  }

  return (
    <box id="opentrope-switch-panel" flexDirection="column" gap={1}>
      {/* Header & Non-Destructive Overlay Mode Bar */}
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
          {`${tr(locale(), "Switches", "开关面板")} · ${props.controller.preset().name}`}
        </text>
        <box flexDirection="row" gap={1}>
          <Show when={props.onOpenStudio || props.controller.canOpenStudio()}>
            <box
              id="opentrope-open-preset-studio"
              backgroundColor={palette().accentInfo}
              paddingLeft={1}
              paddingRight={1}
              onMouseUp={() => (props.onOpenStudio ? props.onOpenStudio() : props.controller.openStudio())}
            >
              <text fg={palette().textInverted} attributes={TextAttributes.BOLD} wrapMode="none">
                {tr(locale(), "[Open Preset Studio]", "[打开预设工坊]")}
              </text>
            </box>
          </Show>
          <text fg={palette().textMuted} wrapMode="none">
            {tr(locale(), "Non-destructive Overlay · Base Read-only", "无损 Overlay · 原预设只读")}
          </text>
        </box>
      </box>

      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <box flexDirection="row" gap={1}>
          <For each={OVERLAY_PROFILE_ORDER}>
            {(mode) => {
              const active = () => props.controller.activeOverlayMode() === mode
              return (
                <box
                  id={`opentrope-overlay-mode-${mode}`}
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

        <box
          id="opentrope-overlay-reset"
          backgroundColor={palette().bgBadge}
          paddingLeft={1}
          paddingRight={1}
          onMouseUp={() => props.controller.resetModeOverlay()}
        >
          <text fg={palette().badgeLock} wrapMode="none">
            {locale() === "zh"
              ? `[重置本档 覆盖:${stats().overriddenPrompts + stats().overriddenRegex}]`
              : `[Reset (${stats().overriddenPrompts + stats().overriddenRegex})]`}
          </text>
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

      {/* Sub-tabs */}
      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={subTabs()}>
          {(tab) => {
            const active = () => props.controller.subTab() === tab.id
            return (
              <box
                id={`opentrope-switch-subtab-${tab.id}`}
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

      <Switch>
        {/* Prompt Blocks (100+) */}
        <Match when={props.controller.subTab() === "prompts"}>
          <box flexDirection="column" gap={1}>
            <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
              <box flexDirection="row" gap={1}>
                <For each={PROMPT_FILTER_IDS}>
                  {(fId) => {
                    const active = () => props.controller.promptFilterMode() === fId
                    return (
                      <box
                        id={`opentrope-prompt-filter-${fId}`}
                        backgroundColor={active() ? palette().bgSelected : palette().bgBadge}
                        paddingLeft={1}
                        paddingRight={1}
                        onMouseUp={() => props.controller.setPromptFilterMode(fId)}
                      >
                        <text fg={active() ? palette().textPrimary : palette().textMuted} wrapMode="none">
                          {promptFilterLabel(fId, locale())}
                        </text>
                      </box>
                    )
                  }}
                </For>
              </box>

              <box flexDirection="row" gap={1}>
                <box onMouseUp={() => props.controller.prevPage()}>
                  <text fg={palette().accentInfo} wrapMode="none">
                    {"<"}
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
                    {">"}
                  </text>
                </box>
              </box>
            </box>

            <Show
              when={props.controller.pagedPromptRows().length > 0}
              fallback={
                <text fg={palette().textMuted}>
                  {tr(locale(), "No matching prompt blocks", "没有匹配的预设提示词模块")}
                </text>
              }
            >
              <box flexDirection="column" gap={0}>
                <For each={props.controller.pagedPromptRows()}>
                  {(row) => (
                    <box
                      id={`opentrope-prompt-toggle-${row.block.identifier}`}
                      flexDirection="row"
                      justifyContent="space-between"
                      gap={1}
                      onMouseUp={() => props.controller.togglePrompt(row.block.identifier)}
                    >
                      <text
                        fg={row.effectiveEnabled ? palette().textPrimary : palette().textMuted}
                        wrapMode="none"
                      >
                        {`${row.effectiveEnabled ? "[✓]" : "[ ]"} ${row.block.name}`}
                        <Show when={row.hasOverride}>
                          <span style={{ fg: palette().diffModified }}>
                            {tr(locale(), " [Override]", " [覆盖]")}
                          </span>
                        </Show>
                        <Show when={row.autoDisabledInWrite && !row.effectiveEnabled}>
                          <span style={{ fg: palette().badgeLock }}>
                            {tr(locale(), " [Write Auto-Muted]", " [写书自动屏蔽]")}
                          </span>
                        </Show>
                      </text>
                      <Show when={!props.compact}>
                        <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                          {row.category}
                        </text>
                      </Show>
                    </box>
                  )}
                </For>
              </box>
            </Show>
          </box>
        </Match>

        {/* Regex Scripts */}
        <Match when={props.controller.subTab() === "regex"}>
          <Show
            when={props.controller.regexRows().length > 0}
            fallback={
              <text fg={palette().textMuted}>
                {tr(locale(), "No regex scripts in this preset", "当前预设未包含正则脚本")}
              </text>
            }
          >
            <box flexDirection="column" gap={0}>
              <For each={props.controller.regexRows()}>
                {(row) => (
                  <box
                    id={`opentrope-regex-toggle-${row.script.id}`}
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    onMouseUp={() => props.controller.toggleRegex(row.script.id)}
                  >
                    <text fg={row.effectiveEnabled ? palette().textPrimary : palette().textMuted} wrapMode="none">
                      {`${row.effectiveEnabled ? "[✓]" : "[ ]"} ${row.script.scriptName}`}
                      <Show when={row.hasOverride}>
                        <span style={{ fg: palette().diffModified }}>
                          {tr(locale(), " [Override]", " [覆盖]")}
                        </span>
                      </Show>
                    </text>
                    <Show when={!props.compact}>
                      <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                        {row.script.findRegex.slice(0, 28)}
                      </text>
                    </Show>
                  </box>
                )}
              </For>
            </box>
          </Show>
        </Match>

        {/* Style Guide Sections (H2 blocks) */}
        <Match when={props.controller.subTab() === "style"}>
          <Show
            when={props.controller.styleSections().length > 0}
            fallback={
              <text fg={palette().textMuted}>
                {tr(locale(), "No style guide sections found", "当前项目未找到设定/文风.md")}
              </text>
            }
          >
            <box flexDirection="column" gap={0}>
              <For each={props.controller.styleSections()}>
                {(section) => (
                  <box
                    id={`opentrope-style-toggle-${section.id}`}
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    onMouseUp={() => props.controller.toggleStyleSection(section.id)}
                  >
                    <text fg={section.enabled ? palette().textPrimary : palette().textMuted} wrapMode="none">
                      {`${section.enabled ? "[✓]" : "[ ]"} ${section.heading}`}
                    </text>
                    <Show when={!props.compact}>
                      <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                        {section.id}
                      </text>
                    </Show>
                  </box>
                )}
              </For>
            </box>
          </Show>
        </Match>

        {/* Worldbook Switch Groups & alternate_greetings */}
        <Match when={props.controller.subTab() === "worldbook"}>
          <box flexDirection="column" gap={1}>
            <Show
              when={props.controller.worldbookGroups().length > 0}
              fallback={
                <text fg={palette().textMuted}>
                  {tr(locale(), "No worldbook switch groups detected", "未检测到世界书路线/文风开关组")}
                </text>
              }
            >
              <For each={props.controller.worldbookGroups()}>
                {(group) => (
                  <box flexDirection="column" gap={0} backgroundColor={palette().bgSurface} paddingLeft={1} paddingRight={1}>
                    <text fg={palette().accentPlan} attributes={TextAttributes.BOLD} wrapMode="none">
                      {`${group.name} (${
                        group.kind === "exclusive"
                          ? tr(locale(), "Exclusive", "互斥单选")
                          : tr(locale(), "Multi-Select", "多选开关")
                      })`}
                    </text>
                    <For each={group.options}>
                      {(opt) => (
                        <box
                          id={`opentrope-wb-opt-${group.id}-${String(opt.uid)}`}
                          onMouseUp={() => props.controller.toggleWorldbookOption(group.id, opt.uid)}
                        >
                          <text fg={opt.enabled ? palette().accentWrite : palette().textMuted} wrapMode="none">
                            {group.kind === "exclusive"
                              ? `${opt.enabled ? "(●)" : "(○)"} ${opt.label}`
                              : `${opt.enabled ? "[✓]" : "[ ]"} ${opt.label}`}
                          </text>
                        </box>
                      )}
                    </For>
                  </box>
                )}
              </For>
            </Show>

            <Show when={props.controller.greetings().length > 0}>
              <box
                id="opentrope-greetings-selector"
                flexDirection="column"
                gap={0}
                backgroundColor={palette().bgSurface}
                paddingLeft={1}
                paddingRight={1}
              >
                <box flexDirection="row" justifyContent="space-between" gap={1}>
                  <text fg={palette().accentTavern} attributes={TextAttributes.BOLD} wrapMode="none">
                    {`${tr(locale(), "Greetings", "多开局选择器")} (${props.controller.selectedGreetingIndex() + 1}/${props.controller.greetings().length})`}
                  </text>
                  <box flexDirection="row" gap={1}>
                    <box onMouseUp={() => props.controller.prevGreeting()}>
                      <text fg={palette().accentInfo} wrapMode="none">
                        {tr(locale(), "< Prev", "< 上一开局")}
                      </text>
                    </box>
                    <box onMouseUp={() => props.controller.nextGreeting()}>
                      <text fg={palette().accentInfo} wrapMode="none">
                        {tr(locale(), "Next >", "下一开局 >")}
                      </text>
                    </box>
                  </box>
                </box>

                <Show when={props.controller.greetings()[props.controller.selectedGreetingIndex()]}>
                  {(selected) => (
                    <>
                      <text fg={palette().textPrimary} wrapMode="none">
                        {`${selected().option.label}`}
                      </text>
                      <text fg={palette().textMuted} wrapMode="none">
                        {selected().preview}
                      </text>
                      <box
                        id="opentrope-greeting-to-seed"
                        backgroundColor={palette().bgBadge}
                        paddingLeft={1}
                        paddingRight={1}
                        onMouseUp={() => props.controller.convertSelectedGreetingToChapter1Seed()}
                      >
                        <text fg={palette().accentWrite} attributes={TextAttributes.BOLD} wrapMode="none">
                          {tr(locale(), "[Use as Ch.1 Outline Seed]", "[转化为第1章细纲种子]")}
                        </text>
                      </box>
                    </>
                  )}
                </Show>
              </box>
            </Show>
          </box>
        </Match>
      </Switch>
    </box>
  )
}
