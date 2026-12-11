/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Outline, Setting & Chapter Tree Panel:
// Navigates 设定/角色|势力|世界观|文风|预设/, 大纲/ (volumes & chapter outlines), and 正文/ with character counts.

import { For, Show, createMemo } from "solid-js"
import { TextAttributes } from "@opentui/core"
import {
  formatCharCount,
  type OutlineCategoryFilter,
  type OutlineTreeController,
} from "../outline-tree"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { AssetBadge } from "../types"

export interface OutlineTreePanelProps {
  readonly controller: OutlineTreeController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly maxRows?: number
}

const FILTER_TABS: ReadonlyArray<{ readonly id: OutlineCategoryFilter; readonly label: string }> = [
  { id: "all", label: "全部" },
  { id: "settings", label: "设定" },
  { id: "outline", label: "大纲" },
  { id: "chapters", label: "正文" },
]

function assetBadgeLabel(badge: AssetBadge): string {
  switch (badge) {
    case "card":
      return "[角色卡]"
    case "lorebook":
      return "[世界书]"
    case "preset":
      return "[预设]"
    case "json":
      return "[JSON]"
    default:
      return ""
  }
}

export function OutlineTreePanel(props: OutlineTreePanelProps) {
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const visibleRows = createMemo(() => {
    const all = props.controller.rows()
    return props.maxRows ? all.slice(0, props.maxRows) : all
  })

  return (
    <box id="opentrope-outline-panel" flexDirection="column" gap={1}>
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
          大纲 · 设定 · 章节树
        </text>
        <text fg={palette().textMuted} wrapMode="none">
          {`${props.controller.summary().chapterCount}章 · ${formatCharCount(props.controller.summary().totalChapterChars)}`}
        </text>
      </box>

      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={FILTER_TABS}>
          {(tab) => {
            const active = () => props.controller.categoryFilter() === tab.id
            return (
              <box
                id={`opentrope-outline-filter-${tab.id}`}
                backgroundColor={active() ? palette().accentPlan : palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => props.controller.setCategoryFilter(tab.id)}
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
        <Show when={!props.compact}>
          <text fg={palette().textMuted} wrapMode="none">
            {`角色${props.controller.summary().characterCount} · 势力${props.controller.summary().factionCount} · 世界观${props.controller.summary().worldCount} · 卷纲${props.controller.summary().volumeCount}`}
          </text>
        </Show>
      </box>

      <Show
        when={visibleRows().length > 0}
        fallback={<text fg={palette().textMuted}>当前目录未发现 设定/、大纲/ 或 正文/ 文件</text>}
      >
        <box flexDirection="column" gap={0}>
          <For each={visibleRows()}>
            {(row, idx) => {
              const selected = () => idx() === props.controller.selectedIndex()
              const indent = "  ".repeat(row.entry.depth)
              const prefix =
                row.entry.kind === "directory"
                  ? row.hasChildren
                    ? row.expanded
                      ? "▼ "
                      : "▶ "
                    : "▫ "
                  : "• "
              const badge = assetBadgeLabel(row.entry.badge)

              return (
                <box
                  id={`opentrope-outline-row-${row.entry.id}`}
                  flexDirection="row"
                  justifyContent="space-between"
                  gap={1}
                  backgroundColor={selected() ? palette().bgSelected : undefined}
                  onMouseUp={() => {
                    if (row.entry.kind === "directory") {
                      props.controller.toggleExpand(row.entry.id)
                    } else {
                      props.controller.moveSelection(idx() - props.controller.selectedIndex())
                      props.controller.activateSelected()
                    }
                  }}
                >
                  <text
                    fg={
                      row.readOnlyLocked
                        ? palette().badgeLock
                        : row.entry.kind === "directory"
                          ? palette().textPrimary
                          : palette().textMuted
                    }
                    attributes={row.entry.kind === "directory" ? TextAttributes.BOLD : 0}
                    wrapMode="none"
                  >
                    {`${indent}${prefix}${row.entry.title}`}
                    <Show when={badge}>
                      <span style={{ fg: palette().accentInfo }}>{` ${badge}`}</span>
                    </Show>
                    <Show when={row.readOnlyLocked}>
                      <span style={{ fg: palette().badgeLock }}> 🔒</span>
                    </Show>
                  </text>

                  <Show when={row.entry.kind === "file" && row.entry.charCount !== undefined}>
                    <text fg={palette().accentWrite} wrapMode="none" flexShrink={0}>
                      {formatCharCount(row.entry.charCount ?? 0)}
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
