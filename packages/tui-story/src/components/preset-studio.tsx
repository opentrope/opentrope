/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Fullscreen Preset Studio (the single full editor for presets, overlays, style guide sections,
// worldbook switch groups, and alternate greetings with Ch.1 outline seed conversion).

import { For, Match, Show, Switch, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { TextAttributes, type BoxRenderable } from "@opentui/core"
import { useKeyboard, useRenderer } from "@opentui/solid"
import { getOverlayProfileLabel, tr } from "../i18n"
import {
  consumeKeyEvent,
  digitKeyToIndex,
  hasCommandModifier,
  isKeyAlreadyHandled,
  registerStoryModal,
  shouldHandlePanelKeyboard,
} from "../keyboard"
import {
  OVERLAY_PROFILE_ORDER,
  SWITCH_SUB_TAB_ORDER,
  type Chapter1SeedPayload,
  type PromptFilterMode,
  type SwitchPanelController,
  type SwitchSubTab,
} from "../switch-panel-model"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { GreetingOption, OverlayProfile, StoryLocale } from "../types"

export interface PresetStudioProps {
  readonly controller: SwitchPanelController
  readonly theme?: Partial<StoryThemePalette>
  readonly locale?: StoryLocale
  readonly focused?: boolean
  readonly keyboardEnabled?: boolean
  readonly onClose?: () => void
  readonly onSelectGreeting?: (greeting: GreetingOption) => void
  readonly onConvertGreetingToSeed?: (payload: Chapter1SeedPayload) => void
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
      return tr(locale, "RP Conflict", "剧场冲突")
  }
}

type WorldbookNavRow =
  | { readonly kind: "worldbook"; readonly groupId: string; readonly optionUid: string | number }
  | { readonly kind: "greeting_seed" }

export function PresetStudio(props: PresetStudioProps) {
  const renderer = useRenderer()
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const stats = () => props.controller.stats()

  const [selectedRowIndex, setSelectedRowIndex] = createSignal(0)
  let containerBox: BoxRenderable | undefined

  onMount(() => {
    const releaseModal = registerStoryModal()
    onCleanup(releaseModal)
  })

  // Reset row cursor when changing sub-tab, overlay profile, filter, or prompt page
  createEffect(() => {
    props.controller.subTab()
    props.controller.activeOverlayMode()
    props.controller.promptFilterMode()
    props.controller.pageIndex()
    setSelectedRowIndex(0)
  })

  const worldbookNavRows = createMemo<readonly WorldbookNavRow[]>(() => {
    const rows: WorldbookNavRow[] = []
    for (const group of props.controller.worldbookGroups()) {
      for (const opt of group.options) {
        rows.push({ kind: "worldbook", groupId: group.id, optionUid: opt.uid })
      }
    }
    if (props.controller.greetings().length > 0) {
      rows.push({ kind: "greeting_seed" })
    }
    return rows
  })

  const worldbookRowIndexMap = createMemo(() => {
    const map = new Map<string, number>()
    worldbookNavRows().forEach((row, idx) => {
      if (row.kind === "worldbook") {
        map.set(`${row.groupId}::${String(row.optionUid)}`, idx)
      } else {
        map.set("__greeting_seed__", idx)
      }
    })
    return map
  })

  const activeRowCount = createMemo(() => {
    const tab = props.controller.subTab()
    if (tab === "prompts") return props.controller.pagedPromptRows().length
    if (tab === "regex") return props.controller.regexRows().length
    if (tab === "style") return props.controller.styleSections().length
    return worldbookNavRows().length
  })

  const clampedRowIndex = createMemo(() => {
    const count = activeRowCount()
    if (count === 0) return 0
    return Math.max(0, Math.min(selectedRowIndex(), count - 1))
  })

  const selectGreetingByIndex = (index: number) => {
    const list = props.controller.greetingOptions()
    if (list.length === 0) return
    const clamped = Math.max(0, Math.min(index, list.length - 1))
    props.controller.selectGreeting(clamped)
    props.onSelectGreeting?.(list[clamped])
  }

  const triggerConvertGreetingToSeed = () => {
    const payload = props.controller.convertGreetingToSeed()
    if (payload) {
      props.onConvertGreetingToSeed?.(payload)
    }
  }

  const moveRowCursor = (delta: 1 | -1) => {
    const tab = props.controller.subTab()
    const count = activeRowCount()
    if (count === 0) return
    const curr = clampedRowIndex()
    if (delta === 1 && curr >= count - 1) {
      if (tab === "prompts" && props.controller.pageIndex() < props.controller.totalPages() - 1) {
        props.controller.nextPage()
        setSelectedRowIndex(0)
      }
      return
    }
    if (delta === -1 && curr <= 0) {
      if (tab === "prompts" && props.controller.pageIndex() > 0) {
        props.controller.prevPage()
        setSelectedRowIndex(Math.max(0, props.controller.pagedPromptRows().length - 1))
      }
      return
    }
    setSelectedRowIndex(Math.max(0, Math.min(count - 1, curr + delta)))
  }

  const toggleOrActivateRow = (allowSeedAction: boolean) => {
    const tab = props.controller.subTab()
    const idx = clampedRowIndex()
    if (tab === "prompts") {
      const row = props.controller.pagedPromptRows()[idx]
      if (row) props.controller.togglePrompt(row.block.identifier)
      return
    }
    if (tab === "regex") {
      const row = props.controller.regexRows()[idx]
      if (row) props.controller.toggleRegex(row.script.id)
      return
    }
    if (tab === "style") {
      const section = props.controller.styleSections()[idx]
      if (section) props.controller.toggleStyleSection(section.id)
      return
    }
    const navRow = worldbookNavRows()[idx]
    if (!navRow) return
    if (navRow.kind === "worldbook") {
      props.controller.toggleWorldbookOption(navRow.groupId, navRow.optionUid)
      return
    }
    if (allowSeedAction) {
      triggerConvertGreetingToSeed()
    }
  }

  const cyclePromptFilter = () => {
    const idx = STUDIO_PROMPT_FILTER_IDS.indexOf(props.controller.promptFilterMode())
    const next = STUDIO_PROMPT_FILTER_IDS[(idx + 1) % STUDIO_PROMPT_FILTER_IDS.length]
    props.controller.setPromptFilterMode(next)
  }

  useKeyboard((evt) => {
    if (isKeyAlreadyHandled(evt)) return
    const allowed = shouldHandlePanelKeyboard({
      container: containerBox,
      currentFocused: renderer.currentFocusedRenderable,
      explicitEnabled: props.keyboardEnabled ?? props.focused,
      ignoreModalGuard: true,
    })
    if (!allowed) return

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
      props.controller.cycleSubTab(evt.shift ? -1 : 1)
      return
    }

    const digitIdx = digitKeyToIndex(evt, SWITCH_SUB_TAB_ORDER.length)
    if (digitIdx >= 0) {
      consumeKeyEvent(evt)
      props.controller.setSubTab(SWITCH_SUB_TAB_ORDER[digitIdx])
      return
    }

    if (key === "m") {
      consumeKeyEvent(evt)
      props.controller.cycleOverlayMode(1)
      return
    }

    if (key === "g") {
      consumeKeyEvent(evt)
      props.controller.saveAsGlobalDefault()
      return
    }

    if (key === "r") {
      consumeKeyEvent(evt)
      props.controller.resetModeOverlay()
      return
    }

    if (key === "up" || key === "k") {
      consumeKeyEvent(evt)
      moveRowCursor(-1)
      return
    }

    if (key === "down" || key === "j") {
      consumeKeyEvent(evt)
      moveRowCursor(1)
      return
    }

    if (key === "space") {
      consumeKeyEvent(evt)
      toggleOrActivateRow(true)
      return
    }

    if (key === "return" || key === "enter") {
      consumeKeyEvent(evt)
      toggleOrActivateRow(true)
      return
    }

    if (key === "left" || key === "h") {
      if (props.controller.greetings().length > 0) {
        consumeKeyEvent(evt)
        selectGreetingByIndex(props.controller.selectedGreetingIndex() - 1)
        return
      }
      if (props.controller.subTab() === "prompts") {
        consumeKeyEvent(evt)
        props.controller.prevPage()
      }
      return
    }

    if (key === "right" || key === "l") {
      if (props.controller.greetings().length > 0) {
        consumeKeyEvent(evt)
        selectGreetingByIndex(props.controller.selectedGreetingIndex() + 1)
        return
      }
      if (props.controller.subTab() === "prompts") {
        consumeKeyEvent(evt)
        props.controller.nextPage()
      }
      return
    }

    if (key === "pageup" || evt.sequence === "[") {
      if (props.controller.subTab() === "prompts") {
        consumeKeyEvent(evt)
        props.controller.prevPage()
      }
      return
    }

    if (key === "pagedown" || evt.sequence === "]") {
      if (props.controller.subTab() === "prompts") {
        consumeKeyEvent(evt)
        props.controller.nextPage()
      }
      return
    }

    if (key === "f" && props.controller.subTab() === "prompts") {
      consumeKeyEvent(evt)
      cyclePromptFilter()
      return
    }

    if (key === "s" && props.controller.subTab() === "worldbook" && props.controller.greetings().length > 0) {
      consumeKeyEvent(evt)
      triggerConvertGreetingToSeed()
    }
  })

  const modeAccent = (mode: OverlayProfile) => {
    if (mode === "tavern") return palette().accentTavern
    if (mode === "write") return palette().accentWrite
    if (mode === "plan") return palette().accentPlan
    return palette().accentInfo
  }

  const subTabs = createMemo<ReadonlyArray<{ readonly id: SwitchSubTab; readonly label: string }>>(() => [
    {
      id: "prompts",
      label: `[1] ${tr(locale(), "Prompts", "预设模块")} (${stats().enabledPrompts}/${stats().totalPrompts})`,
    },
    {
      id: "regex",
      label: `[2] ${tr(locale(), "Regex", "正则")} (${stats().enabledRegex}/${stats().totalRegex})`,
    },
    {
      id: "style",
      label: `[3] ${tr(locale(), "Style Guide", "文风指南")} (${stats().enabledStyleSections}/${stats().totalStyleSections})`,
    },
    {
      id: "worldbook",
      label: `[4] ${tr(locale(), "Worldbook & Greetings", "世界书与开场白")}`,
    },
  ])

  const selectedGreetingItem = createMemo(() => {
    const list = props.controller.greetings()
    if (list.length === 0) return undefined
    const idx = Math.max(0, Math.min(props.controller.selectedGreetingIndex(), list.length - 1))
    return list[idx]
  })

  return (
    <box
      id="opentrope-preset-studio"
      ref={(node: BoxRenderable) => {
        containerBox = node
      }}
      focusable
      flexDirection="column"
      backgroundColor={palette().bgBase}
      borderColor={palette().border}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      gap={1}
      onMouseDown={() => containerBox?.focus()}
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
            {tr(locale(), "Presets:", "预设列表：")}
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
          {tr(locale(), "Source preset JSON stays read-only", "原始预设文件只读无损")}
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

              <Show
                when={props.controller.pagedPromptRows().length > 0}
                fallback={
                  <text fg={palette().textMuted}>
                    {tr(locale(), "No matching prompt blocks", "没有匹配的预设提示词模块")}
                  </text>
                }
              >
                <For each={props.controller.pagedPromptRows()}>
                  {(row, idx) => {
                    const selected = () => idx() === clampedRowIndex()
                    return (
                      <box
                        id={`opentrope-studio-prompt-${row.block.identifier}`}
                        flexDirection="row"
                        justifyContent="space-between"
                        gap={1}
                        backgroundColor={selected() ? palette().bgSelected : undefined}
                        onMouseUp={() => {
                          setSelectedRowIndex(idx())
                          props.controller.togglePrompt(row.block.identifier)
                        }}
                      >
                        <text
                          fg={row.effectiveEnabled ? palette().textPrimary : palette().textMuted}
                          attributes={selected() ? TextAttributes.BOLD : 0}
                          wrapMode="none"
                        >
                          {`${selected() ? "▸ " : "  "}${row.effectiveEnabled ? "[x]" : "[ ]"} ${row.block.name}`}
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
                    )
                  }}
                </For>
              </Show>
            </box>
          </Match>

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
                  {(row, idx) => {
                    const selected = () => idx() === clampedRowIndex()
                    return (
                      <box
                        id={`opentrope-studio-regex-${row.script.id}`}
                        flexDirection="row"
                        justifyContent="space-between"
                        gap={1}
                        backgroundColor={selected() ? palette().bgSelected : undefined}
                        onMouseUp={() => {
                          setSelectedRowIndex(idx())
                          props.controller.toggleRegex(row.script.id)
                        }}
                      >
                        <text
                          fg={row.effectiveEnabled ? palette().textPrimary : palette().textMuted}
                          attributes={selected() ? TextAttributes.BOLD : 0}
                          wrapMode="none"
                        >
                          {`${selected() ? "▸ " : "  "}${row.effectiveEnabled ? "[x]" : "[ ]"} ${row.script.scriptName}`}
                          <Show when={row.hasOverride}>
                            <span style={{ fg: palette().diffModified }}>
                              {tr(locale(), " [override]", " [已覆盖]")}
                            </span>
                          </Show>
                        </text>
                        <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                          {row.script.findRegex.slice(0, 32)}
                        </text>
                      </box>
                    )
                  }}
                </For>
              </box>
            </Show>
          </Match>

          <Match when={props.controller.subTab() === "style"}>
            <Show
              when={props.controller.styleSections().length > 0}
              fallback={
                <text fg={palette().textMuted}>
                  {tr(locale(), "No style guide sections found", "未找到文风指南章节（设定/文风.md）")}
                </text>
              }
            >
              <box flexDirection="column" gap={0}>
                <For each={props.controller.styleSections()}>
                  {(section, idx) => {
                    const selected = () => idx() === clampedRowIndex()
                    return (
                      <box
                        id={`opentrope-studio-style-${section.id}`}
                        flexDirection="row"
                        justifyContent="space-between"
                        gap={1}
                        backgroundColor={selected() ? palette().bgSelected : undefined}
                        onMouseUp={() => {
                          setSelectedRowIndex(idx())
                          props.controller.toggleStyleSection(section.id)
                        }}
                      >
                        <text
                          fg={section.enabled ? palette().textPrimary : palette().textMuted}
                          attributes={selected() ? TextAttributes.BOLD : 0}
                          wrapMode="none"
                        >
                          {`${selected() ? "▸ " : "  "}${section.enabled ? "[x]" : "[ ]"} ${section.heading}`}
                        </text>
                        <text fg={palette().textMuted} wrapMode="none" flexShrink={0}>
                          {section.id}
                        </text>
                      </box>
                    )
                  }}
                </For>
              </box>
            </Show>
          </Match>

          <Match when={props.controller.subTab() === "worldbook"}>
            <box flexDirection="column" gap={1}>
              <Show
                when={props.controller.worldbookGroups().length > 0}
                fallback={
                  <text fg={palette().textMuted}>
                    {tr(locale(), "No worldbook switch groups detected", "未检测到世界书路线或文风开关组")}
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
                        {(opt) => {
                          const rowIdx = () => worldbookRowIndexMap().get(`${group.id}::${String(opt.uid)}`) ?? -1
                          const selected = () => rowIdx() >= 0 && rowIdx() === clampedRowIndex()
                          return (
                            <box
                              id={`opentrope-studio-wb-${group.id}-${String(opt.uid)}`}
                              backgroundColor={selected() ? palette().bgSelected : undefined}
                              onMouseUp={() => {
                                if (rowIdx() >= 0) setSelectedRowIndex(rowIdx())
                                props.controller.toggleWorldbookOption(group.id, opt.uid)
                              }}
                            >
                              <text
                                fg={opt.enabled ? palette().accentWrite : palette().textMuted}
                                attributes={selected() ? TextAttributes.BOLD : 0}
                                wrapMode="none"
                              >
                                {`${selected() ? "▸ " : "  "}${
                                  group.kind === "exclusive"
                                    ? `${opt.enabled ? "(●)" : "(○)"} ${opt.label}`
                                    : `${opt.enabled ? "[x]" : "[ ]"} ${opt.label}`
                                }`}
                              </text>
                            </box>
                          )
                        }}
                      </For>
                    </box>
                  )}
                </For>
              </Show>

              {/* Greetings Selector & Chapter 1 Outline Seed (absorbed from SwitchPanel) */}
              <Show when={props.controller.greetings().length > 0}>
                <box
                  id="opentrope-studio-greetings-selector"
                  flexDirection="column"
                  gap={0}
                  backgroundColor={palette().bgSurface}
                  paddingLeft={1}
                  paddingRight={1}
                >
                  <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
                    <text fg={palette().accentTavern} attributes={TextAttributes.BOLD} wrapMode="none">
                      {`${tr(locale(), "Greetings", "开场白选择")} (${props.controller.selectedGreetingIndex() + 1}/${props.controller.greetings().length})`}
                    </text>
                    <box flexDirection="row" gap={1}>
                      <box
                        id="opentrope-studio-greeting-prev"
                        onMouseUp={() => selectGreetingByIndex(props.controller.selectedGreetingIndex() - 1)}
                      >
                        <text fg={palette().accentInfo} wrapMode="none">
                          {tr(locale(), "◀ Prev", "◀ 上一条")}
                        </text>
                      </box>
                      <For each={props.controller.greetings()}>
                        {(item, idx) => (
                          <box
                            id={`opentrope-studio-greeting-idx-${idx()}`}
                            backgroundColor={item.isSelected ? palette().accentTavern : palette().bgBadge}
                            paddingLeft={1}
                            paddingRight={1}
                            onMouseUp={() => selectGreetingByIndex(idx())}
                          >
                            <text
                              fg={item.isSelected ? palette().textInverted : palette().textMuted}
                              attributes={item.isSelected ? TextAttributes.BOLD : 0}
                              wrapMode="none"
                            >
                              {`#${idx() + 1}`}
                            </text>
                          </box>
                        )}
                      </For>
                      <box
                        id="opentrope-studio-greeting-next"
                        onMouseUp={() => selectGreetingByIndex(props.controller.selectedGreetingIndex() + 1)}
                      >
                        <text fg={palette().accentInfo} wrapMode="none">
                          {tr(locale(), "Next ▶", "下一条 ▶")}
                        </text>
                      </box>
                    </box>
                  </box>

                  <Show when={selectedGreetingItem()}>
                    {(selected) => {
                      const seedRowIdx = () => worldbookRowIndexMap().get("__greeting_seed__") ?? -1
                      const seedSelected = () => seedRowIdx() >= 0 && seedRowIdx() === clampedRowIndex()
                      return (
                        <>
                          <text fg={palette().textPrimary} wrapMode="none">
                            {selected().option.label}
                          </text>
                          <text fg={palette().textMuted} wrapMode="none">
                            {selected().preview}
                          </text>
                          <box
                            id="opentrope-studio-greeting-to-seed"
                            backgroundColor={seedSelected() ? palette().accentWrite : palette().bgBadge}
                            paddingLeft={1}
                            paddingRight={1}
                            onMouseUp={() => {
                              if (seedRowIdx() >= 0) setSelectedRowIndex(seedRowIdx())
                              triggerConvertGreetingToSeed()
                            }}
                          >
                            <text
                              fg={seedSelected() ? palette().textInverted : palette().accentWrite}
                              attributes={TextAttributes.BOLD}
                              wrapMode="none"
                            >
                              {`${seedSelected() ? "▸ " : ""}${tr(
                                locale(),
                                "[Use as Ch.1 Outline Seed]",
                                "[设为第1章细纲种子]",
                              )}`}
                            </text>
                          </box>
                        </>
                      )
                    }}
                  </Show>
                </box>
              </Show>
            </box>
          </Match>
        </Switch>
      </scrollbox>

      {/* Keyboard Hints */}
      <text fg={palette().textMuted} wrapMode="none">
        {tr(
          locale(),
          "Keys: 1-4/Tab tabs · m mode · ↑/↓ move · Space toggle · ←/→ greetings · g global default · r reset · Esc close",
          "快捷键：1-4/Tab 切页 · m 模式 · ↑/↓ 移动 · Space 切换 · ←/→ 开场白 · g 全局默认 · r 重置 · Esc 关闭",
        )}
      </text>
    </box>
  )
}
