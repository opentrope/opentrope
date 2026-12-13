/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Native Terminal Variable Panel for Default Web-Novel Schema & MVU stat_data trees
// with diff highlights (+/~/-), search/filter, and automatic HTML/iframe degradation.

import { For, Show, createEffect, createMemo } from "solid-js"
import { TextAttributes, type RGBA } from "@opentui/core"
import { getFlavorLabel, tr } from "../i18n"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { StoryLocale, VariableDiffStatus, VariableTreeNode } from "../types"
import type { VariablePanelController } from "../variable-panel-model"

export interface VariablePanelProps {
  readonly controller: VariablePanelController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly maxRows?: number
  readonly locale?: StoryLocale
}

function diffSymbol(status: VariableDiffStatus): string {
  if (status === "added") return "+"
  if (status === "modified") return "~"
  if (status === "removed") return "-"
  return " "
}

function diffColor(status: VariableDiffStatus, palette: StoryThemePalette): RGBA {
  if (status === "added") return palette.diffAdded
  if (status === "modified") return palette.diffModified
  if (status === "removed") return palette.diffRemoved
  return palette.textPrimary
}

function formatTableRow(node: VariableTreeNode, compact: boolean): string {
  const pathCol = compact ? node.label : node.path
  const maxKeyWidth = compact ? 16 : 26
  const paddedKey = pathCol.length > maxKeyWidth ? `${pathCol.slice(0, maxKeyWidth - 1)}…` : pathCol.padEnd(maxKeyWidth, " ")
  const valPart =
    node.previousDisplayValue && node.diffStatus === "modified"
      ? `${node.previousDisplayValue} -> ${node.displayValue}`
      : node.displayValue
  return `${paddedKey} │ ${valPart}`
}

export function VariablePanel(props: VariablePanelProps) {
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const visibleNodes = createMemo(() => {
    const all = props.controller.nodes()
    return props.maxRows ? all.slice(0, props.maxRows) : all
  })

  return (
    <box id="opentrope-variable-panel" flexDirection="column" gap={1}>
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
          {`${tr(locale(), "Variables", "变量面板")} · ${getFlavorLabel(props.controller.flavor(), locale())}`}
        </text>
        <box flexDirection="row" gap={1}>
          <Show when={props.controller.diffCounts().added > 0}>
            <text fg={palette().diffAdded} wrapMode="none">
              {`+${props.controller.diffCounts().added}`}
            </text>
          </Show>
          <Show when={props.controller.diffCounts().modified > 0}>
            <text fg={palette().diffModified} wrapMode="none">
              {`~${props.controller.diffCounts().modified}`}
            </text>
          </Show>
          <Show when={props.controller.diffCounts().removed > 0}>
            <text fg={palette().diffRemoved} wrapMode="none">
              {`-${props.controller.diffCounts().removed}`}
            </text>
          </Show>
          <text fg={palette().textMuted} wrapMode="none">
            {`${props.controller.totalLeafCount()} ${tr(locale(), "items", "项")}`}
          </text>
        </box>
      </box>

      <box flexDirection="row" gap={1} flexWrap="wrap">
        <box
          id="opentrope-var-view-toggle"
          backgroundColor={palette().bgBadge}
          paddingLeft={1}
          paddingRight={1}
          onMouseUp={() => props.controller.toggleViewMode()}
        >
          <text fg={palette().accentInfo} wrapMode="none">
            {props.controller.viewMode() === "tree"
              ? tr(locale(), "[Tree View]", "[树形视图]")
              : tr(locale(), "[Table View]", "[表格视图]")}
          </text>
        </box>
        <box
          id="opentrope-var-diff-filter"
          backgroundColor={props.controller.onlyChanged() ? palette().accentPlan : palette().bgBadge}
          paddingLeft={1}
          paddingRight={1}
          onMouseUp={() => props.controller.toggleOnlyChanged()}
        >
          <text fg={props.controller.onlyChanged() ? palette().textInverted : palette().textMuted} wrapMode="none">
            {props.controller.onlyChanged()
              ? tr(locale(), "[✓ Diff Only]", "[✓ 仅看变更]")
              : tr(locale(), "[Diff Only]", "[仅看变更]")}
          </text>
        </box>
        <Show when={!props.compact}>
          <box
            backgroundColor={palette().bgBadge}
            paddingLeft={1}
            paddingRight={1}
            onMouseUp={() => props.controller.expandAll()}
          >
            <text fg={palette().textMuted} wrapMode="none">
              {tr(locale(), "[Expand All]", "[全展开]")}
            </text>
          </box>
          <box
            backgroundColor={palette().bgBadge}
            paddingLeft={1}
            paddingRight={1}
            onMouseUp={() => props.controller.collapseAll()}
          >
            <text fg={palette().textMuted} wrapMode="none">
              {tr(locale(), "[Collapse All]", "[全折叠]")}
            </text>
          </box>
        </Show>
        <Show when={props.controller.searchQuery().trim().length > 0}>
          <text fg={palette().badgeWarn} wrapMode="none">
            {`${tr(locale(), "Filter", "筛选")}: "${props.controller.searchQuery()}"`}
          </text>
        </Show>
      </box>

      <Show when={props.controller.summary()}>
        {(summary) => (
          <box
            id="opentrope-novel-summary"
            flexDirection="column"
            backgroundColor={palette().bgSurface}
            paddingLeft={1}
            paddingRight={1}
          >
            <Show when={summary().positionText}>
              {(pos) => (
                <text fg={palette().accentPlan} wrapMode="none">
                  {`${tr(locale(), "Anchor", "锚点")}: ${pos()}`}
                </text>
              )}
            </Show>
            <text fg={palette().textMuted} wrapMode="none">
              {locale() === "zh"
                ? `角色 ${summary().characterCount} · 伏笔 已埋${summary().foreshadowingCounts.planted}/推进${summary().foreshadowingCounts.progressed}/回收${summary().foreshadowingCounts.resolved} · 时间线 ${summary().timelineCount} · 下章承诺 ${summary().commitmentCount}`
                : `Chars ${summary().characterCount} · Foreshadow ${summary().foreshadowingCounts.planted}/${summary().foreshadowingCounts.progressed}/${summary().foreshadowingCounts.resolved} · Timeline ${summary().timelineCount} · Commits ${summary().commitmentCount}`}
            </text>
            <Show when={!props.compact && summary().commitmentsPreview.length > 0}>
              <text fg={palette().textPrimary} wrapMode="none">
                {`${tr(locale(), "Next", "承诺")}: ${summary().commitmentsPreview.join(tr(locale(), "; ", "；"))}`}
              </text>
            </Show>
          </box>
        )}
      </Show>

      <Show
        when={visibleNodes().length > 0}
        fallback={
          <text fg={palette().textMuted}>
            {props.controller.searchQuery() || props.controller.onlyChanged()
              ? tr(locale(), "No variables match current filter", "没有匹配当前筛选条件的变量节点")
              : tr(locale(), "No variable snapshot loaded yet", "暂无变量快照数据")}
          </text>
        }
      >
        <box flexDirection="column" gap={0}>
          <For each={visibleNodes()}>
            {(node, idx) => {
              const selected = () => idx() === props.controller.selectedIndex()
              const indent = "  ".repeat(node.depth)
              const caret = node.expandable ? (node.expanded ? "▼ " : "▶ ") : "• "
              const marker = diffSymbol(node.diffStatus)
              const fg = () => diffColor(node.diffStatus, palette())

              return (
                <box
                  id={`opentrope-var-row-${node.path}`}
                  flexDirection="row"
                  justifyContent="space-between"
                  backgroundColor={selected() ? palette().bgSelected : undefined}
                  onMouseUp={() => {
                    if (node.expandable) props.controller.toggleExpand(node.path)
                  }}
                >
                  <Show
                    when={props.controller.viewMode() === "tree"}
                    fallback={
                      <text fg={fg()} wrapMode="none">
                        {`${marker} ${formatTableRow(node, Boolean(props.compact))}`}
                      </text>
                    }
                  >
                    <text fg={fg()} wrapMode="none">
                      {`${marker} ${indent}${caret}${node.label}: `}
                      <Show when={node.previousDisplayValue && node.diffStatus === "modified"}>
                        <span style={{ fg: palette().textMuted }}>{`${node.previousDisplayValue} -> `}</span>
                      </Show>
                      <span style={{ fg: node.diffStatus === "unchanged" ? palette().textMuted : fg() }}>
                        {node.displayValue}
                      </span>
                      <Show when={node.badge}>
                        {(b) => <span style={{ fg: palette().accentInfo }}>{` [${b()}]`}</span>}
                      </Show>
                      <Show when={node.hasDescendantDiff && node.diffStatus === "unchanged"}>
                        <span style={{ fg: palette().diffModified }}> *</span>
                      </Show>
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
        </box>
      </Show>
    </box>
  )
}
