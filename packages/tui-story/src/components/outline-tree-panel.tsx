/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Outline, Setting & Chapter Tree Panel:
// Navigates 设定/角色|势力|世界观|文风|预设/, 大纲/ (volumes & chapter outlines), and 正文/ with character counts.

import { For, Show, createMemo } from "solid-js"
import { TextAttributes, type BoxRenderable } from "@opentui/core"
import { useKeyboard, useRenderer } from "@opentui/solid"
import { getOutlineCategoryDirLabel, tr } from "../i18n"
import {
  consumeKeyEvent,
  hasCommandModifier,
  isKeyAlreadyHandled,
  shouldHandlePanelKeyboard,
} from "../keyboard"
import {
  formatCharCount,
  OUTLINE_CATEGORY_FILTER_ORDER,
  type OutlineCategoryFilter,
  type OutlineTreeController,
} from "../outline-tree"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { AssetBadge, StoryLocale, StoryTreeEntry } from "../types"

export interface OutlineTreePanelProps {
  readonly controller: OutlineTreeController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly maxRows?: number
  readonly locale?: StoryLocale
  readonly focused?: boolean
  readonly keyboardEnabled?: boolean
}

function filterLabel(id: OutlineCategoryFilter, locale: StoryLocale): string {
  switch (id) {
    case "all":
      return tr(locale, "All", "全部")
    case "settings":
      return tr(locale, "Settings", "设定")
    case "outline":
      return tr(locale, "Outline", "大纲")
    case "chapters":
      return tr(locale, "Manuscript", "正文")
  }
}

function assetBadgeLabel(badge: AssetBadge, locale: StoryLocale): string {
  switch (badge) {
    case "card":
      return tr(locale, "[Card]", "[角色卡]")
    case "lorebook":
      return tr(locale, "[Lorebook]", "[世界书]")
    case "preset":
      return tr(locale, "[Preset]", "[预设]")
    case "json":
      return "[JSON]"
    default:
      return ""
  }
}

function localizedEntryTitle(
  entry: StoryTreeEntry,
  summary: ReturnType<OutlineTreeController["summary"]>,
  locale: StoryLocale,
): string {
  if (entry.kind !== "directory") return entry.title
  const dirLabel = getOutlineCategoryDirLabel(entry.category, locale)
  if (!dirLabel) return entry.title
  if (entry.category === "settings_root") {
    return `${dirLabel} (${summary.settingsCount})`
  }
  if (entry.category === "outline_root") {
    return `${dirLabel} (${summary.outlineCount})`
  }
  if (entry.category === "chapters_root") {
    return `${dirLabel} (${summary.chapterCount}${tr(locale, " ch", "章")} · ${formatCharCount(summary.totalChapterChars, locale)})`
  }
  return `${dirLabel} (${entry.children?.length ?? 0})`
}

export function OutlineTreePanel(props: OutlineTreePanelProps) {
  const renderer = useRenderer()
  const locale = () => props.locale ?? "en"
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const visibleRows = createMemo(() => {
    const all = props.controller.rows()
    return props.maxRows ? all.slice(0, props.maxRows) : all
  })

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
    if (key === "up" || key === "k") {
      consumeKeyEvent(evt)
      props.controller.moveSelection(-1)
      return
    }
    if (key === "down" || key === "j") {
      consumeKeyEvent(evt)
      props.controller.moveSelection(1)
      return
    }
    if (key === "space") {
      const row = props.controller.selectedRow()
      if (!row || row.entry.kind !== "directory") return
      consumeKeyEvent(evt)
      props.controller.toggleExpand(row.entry.id)
      return
    }
    if (key === "return" || key === "enter") {
      if (!props.controller.selectedRow()) return
      consumeKeyEvent(evt)
      props.controller.activateSelected()
      return
    }
    if (key === "f") {
      consumeKeyEvent(evt)
      props.controller.cycleCategoryFilter(1)
    }
  })

  return (
    <box
      id="opentrope-outline-panel"
      ref={(node: BoxRenderable) => {
        containerBox = node
      }}
      flexDirection="column"
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
          {tr(locale(), "Outline · Settings · Manuscript", "大纲 · 设定 · 正文")}
        </text>
        <text fg={palette().textMuted} wrapMode="none">
          {`${props.controller.summary().chapterCount}${tr(locale(), " ch", "章")} · ${formatCharCount(props.controller.summary().totalChapterChars, locale())}`}
        </text>
      </box>

      <box flexDirection="row" gap={1} flexWrap="wrap">
        <For each={OUTLINE_CATEGORY_FILTER_ORDER}>
          {(tabId) => {
            const active = () => props.controller.categoryFilter() === tabId
            return (
              <box
                id={`opentrope-outline-filter-${tabId}`}
                backgroundColor={active() ? palette().accentPlan : palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => props.controller.setCategoryFilter(tabId)}
              >
                <text
                  fg={active() ? palette().textInverted : palette().textMuted}
                  attributes={active() ? TextAttributes.BOLD : 0}
                  wrapMode="none"
                >
                  {filterLabel(tabId, locale())}
                </text>
              </box>
            )
          }}
        </For>
        <Show when={!props.compact}>
          <text fg={palette().textMuted} wrapMode="none">
            {locale() === "zh"
              ? `角色${props.controller.summary().characterCount} · 势力${props.controller.summary().factionCount} · 世界观${props.controller.summary().worldCount} · 卷纲${props.controller.summary().volumeCount}`
              : `Chars ${props.controller.summary().characterCount} · Factions ${props.controller.summary().factionCount} · World ${props.controller.summary().worldCount} · Volumes ${props.controller.summary().volumeCount}`}
          </text>
        </Show>
      </box>

      <Show
        when={visibleRows().length > 0}
        fallback={
          <text fg={palette().textMuted}>
            {tr(
              locale(),
              "No Settings, Outline, or Manuscript files found in this workspace",
              "当前目录未发现 设定/、大纲/ 或 正文/ 文件",
            )}
          </text>
        }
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
              const badge = assetBadgeLabel(row.entry.badge, locale())
              const titleText = localizedEntryTitle(row.entry, props.controller.summary(), locale())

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
                    {`${indent}${prefix}${titleText}`}
                    <Show when={badge}>
                      <span style={{ fg: palette().accentInfo }}>{` ${badge}`}</span>
                    </Show>
                    <Show when={row.readOnlyLocked}>
                      <span style={{ fg: palette().badgeLock }}> 🔒</span>
                    </Show>
                  </text>

                  <Show when={row.entry.kind === "file" && row.entry.charCount !== undefined}>
                    <text fg={palette().accentWrite} wrapMode="none" flexShrink={0}>
                      {formatCharCount(row.entry.charCount ?? 0, locale())}
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
        </box>
      </Show>

      <Show when={!props.compact}>
        <text fg={palette().textMuted} wrapMode="none">
          {tr(
            locale(),
            "Keys: ↑/↓ move · Space/Enter open folder or file · f cycle filter",
            "快捷键：↑/↓ 移动 · Space/Enter 展开或选中 · f 切换分类筛选",
          )}
        </text>
      </Show>
    </box>
  )
}
