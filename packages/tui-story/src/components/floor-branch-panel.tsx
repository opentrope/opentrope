/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Floor/Message Log & Branch Panel:
// Lists tavern CoW branches and chapter snapshots, < 1/3 > swipe navigation,
// rollback confirmation, and 1-click conversion actions (提炼为细纲 / 润色收编为正文 / 合并变量回主线).

import { For, Show, createEffect, createMemo } from "solid-js"
import { TextAttributes } from "@opentui/core"
import {
  getFloorConversionActions,
  type FloorBranchController,
} from "../floor-branch-model"
import { getMergeStrategyLabel, tr } from "../i18n"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { StoryLocale, VariableMergeStrategy } from "../types"

export interface FloorBranchPanelProps {
  readonly controller: FloorBranchController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly maxFloors?: number
  readonly locale?: StoryLocale
}

const MERGE_STRATEGIES: readonly VariableMergeStrategy[] = ["deep_merge", "overwrite", "patch_only"]

export function FloorBranchPanel(props: FloorBranchPanelProps) {
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const visibleFloors = createMemo(() => {
    const all = props.controller.floors()
    return props.maxFloors ? all.slice(-props.maxFloors) : all
  })

  const cycleStrategy = () => {
    const curr = props.controller.mergeStrategy()
    const next = MERGE_STRATEGIES[(MERGE_STRATEGIES.indexOf(curr) + 1) % MERGE_STRATEGIES.length]
    props.controller.setMergeStrategy(next)
  }

  return (
    <box id="opentrope-floor-branch-panel" flexDirection="column" gap={1}>
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
          {tr(locale(), "Floor Log · Branch Snapshots", "楼层日志 · 分支快照")}
        </text>
        <Show when={props.controller.activeBranch()}>
          {(branch) => (
            <text fg={palette().accentTavern} wrapMode="none">
              {locale() === "zh"
                ? `⎇ ${branch().name} (${branch().floorCount}楼 · 变量Δ${branch().variableDiffCount})`
                : `⎇ ${branch().name} (${branch().floorCount} fl · Δ${branch().variableDiffCount})`}
            </text>
          )}
        </Show>
      </box>

      {/* Async Action Status Banner */}
      <Show when={props.controller.busyAction() || props.controller.actionError()}>
        <box
          id="opentrope-branch-action-status"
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

      {/* CoW Branches Selector */}
      <box flexDirection="column" gap={0}>
        <text fg={palette().textMuted} wrapMode="none">
          {tr(locale(), "CoW Branches:", "分支列表 (CoW Branches):")}
        </text>
        <box flexDirection="row" gap={1} flexWrap="wrap">
          <For each={props.controller.branches()}>
            {(branch) => {
              const active = () => branch.id === props.controller.activeBranchId()
              return (
                <box
                  id={`opentrope-branch-chip-${branch.id}`}
                  backgroundColor={active() ? palette().accentTavern : palette().bgBadge}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => props.controller.selectBranch(branch.id)}
                >
                  <text
                    fg={active() ? palette().textInverted : palette().textMuted}
                    attributes={active() ? TextAttributes.BOLD : 0}
                    wrapMode="none"
                  >
                    {`${branch.isMain ? "★" : "⎇"} ${branch.name}`}
                    <Show when={!props.compact && branch.forkedFromChapter !== undefined}>
                      {tr(
                        locale(),
                        ` (from Ch.${branch.forkedFromChapter})`,
                        ` (自第${branch.forkedFromChapter}章)`,
                      )}
                    </Show>
                  </text>
                </box>
              )
            }}
          </For>
        </box>
      </box>

      {/* Chapter Snapshots with Fork trigger */}
      <Show when={props.controller.snapshots().length > 0}>
        <box flexDirection="column" gap={0}>
          <text fg={palette().textMuted} wrapMode="none">
            {tr(
              locale(),
              "Mainline Chapter Snapshots (click to Fork):",
              "主线章节快照 (点击 Fork 试戏分支):",
            )}
          </text>
          <box flexDirection="row" gap={1} flexWrap="wrap">
            <For each={props.controller.snapshots().slice(0, props.compact ? 3 : 6)}>
              {(snap) => (
                <box
                  id={`opentrope-snapshot-fork-${snap.snapshotId}`}
                  backgroundColor={palette().bgBadge}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => props.controller.forkFromSnapshot(snap.snapshotId)}
                >
                  <text fg={palette().accentPlan} wrapMode="none">
                    {tr(locale(), `+ Fork Ch.${snap.chapterNumber}`, `+ Fork 第${snap.chapterNumber}章`)}
                  </text>
                </box>
              )}
            </For>
          </box>
        </box>
      </Show>

      {/* Rollback Confirmation Banner */}
      <Show when={props.controller.pendingRollbackFloor() !== null}>
        <box
          id="opentrope-rollback-confirm"
          flexDirection="row"
          justifyContent="space-between"
          backgroundColor={palette().bgSurface}
          paddingLeft={1}
          paddingRight={1}
          gap={1}
        >
          <text fg={palette().badgeWarn} attributes={TextAttributes.BOLD} wrapMode="none">
            {tr(
              locale(),
              `Rollback to floor #${props.controller.pendingRollbackFloor()} (later floors will be trimmed)?`,
              `确认回滚至第 #${props.controller.pendingRollbackFloor()} 楼（之后楼层将被裁切）？`,
            )}
          </text>
          <box flexDirection="row" gap={1}>
            <box
              id="opentrope-rollback-yes"
              backgroundColor={palette().diffRemoved}
              paddingLeft={1}
              paddingRight={1}
              onMouseUp={() => props.controller.confirmRollback()}
            >
              <text fg={palette().textInverted} attributes={TextAttributes.BOLD} wrapMode="none">
                {tr(locale(), "[Confirm Rollback]", "[确认回滚]")}
              </text>
            </box>
            <box
              id="opentrope-rollback-no"
              backgroundColor={palette().bgBadge}
              paddingLeft={1}
              paddingRight={1}
              onMouseUp={() => props.controller.cancelRollback()}
            >
              <text fg={palette().textPrimary} wrapMode="none">
                {tr(locale(), "[Cancel]", "[取消]")}
              </text>
            </box>
          </box>
        </box>
      </Show>

      {/* Floor/Message Log */}
      <Show
        when={visibleFloors().length > 0}
        fallback={
          <text fg={palette().textMuted}>
            {tr(locale(), "No roleplay floors in this branch yet", "当前分支尚无推演楼层记录")}
          </text>
        }
      >
        <box flexDirection="column" gap={0}>
          <For each={visibleFloors()}>
            {(item, idx) => {
              const selected = () => idx() === props.controller.selectedFloorIndex()
              return (
                <box
                  id={`opentrope-floor-row-${item.floor.nodeId}`}
                  flexDirection="column"
                  backgroundColor={selected() ? palette().bgSelected : undefined}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => props.controller.selectFloorAt(idx())}
                >
                  <box flexDirection="row" justifyContent="space-between" gap={1}>
                    <text
                      fg={item.inSelectedRange ? palette().accentWrite : palette().textPrimary}
                      attributes={selected() ? TextAttributes.BOLD : 0}
                      wrapMode="none"
                    >
                      {`${item.inSelectedRange ? "▣" : "▫"} #${item.floor.floorIndex} [${item.floor.speaker}]`}
                      <Show when={(item.floor.variablePatchCount ?? 0) > 0}>
                        <span style={{ fg: palette().diffModified }}>{` Δ${item.floor.variablePatchCount}`}</span>
                      </Show>
                    </text>

                    <box flexDirection="row" gap={1} flexShrink={0}>
                      <box
                        id={`opentrope-swipe-prev-${item.floor.nodeId}`}
                        onMouseUp={() => props.controller.prevSwipe(item.floor.nodeId)}
                      >
                        <text fg={item.canPrevSwipe ? palette().accentInfo : palette().textMuted} wrapMode="none">
                          {"<"}
                        </text>
                      </box>
                      <text
                        id={`opentrope-swipe-badge-${item.floor.nodeId}`}
                        fg={palette().textPrimary}
                        wrapMode="none"
                      >
                        {`${item.activeSwipeIndex + 1}/${item.swipeCount}`}
                      </text>
                      <box
                        id={`opentrope-swipe-next-${item.floor.nodeId}`}
                        onMouseUp={() => props.controller.nextSwipe(item.floor.nodeId)}
                      >
                        <text fg={item.canNextSwipe ? palette().accentInfo : palette().textMuted} wrapMode="none">
                          {">"}
                        </text>
                      </box>
                      <Show when={!props.compact}>
                        <box
                          id={`opentrope-rollback-btn-${item.floor.nodeId}`}
                          onMouseUp={() => props.controller.requestRollback(item.floor.floorIndex)}
                        >
                          <text fg={palette().badgeLock} wrapMode="none">
                            {tr(locale(), "[Rollback]", "[回滚]")}
                          </text>
                        </box>
                      </Show>
                    </box>
                  </box>

                  <text fg={palette().textMuted} wrapMode="none">
                    {`  ${item.previewText}`}
                  </text>

                  <Show when={item.foldedChips.length > 0}>
                    <text fg={palette().accentInfo} wrapMode="none">
                      {`  ${item.foldedChips.slice(0, 2).join(" ")}`}
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
        </box>
      </Show>

      {/* 1-Click Conversion Actions */}
      <box flexDirection="column" gap={0} backgroundColor={palette().bgSurface} paddingLeft={1} paddingRight={1}>
        <box flexDirection="row" justifyContent="space-between" gap={1}>
          <text fg={palette().textMuted} wrapMode="none">
            {tr(locale(), "1-Click Actions:", "一键转化操作:")}
          </text>
          <box onMouseUp={cycleStrategy}>
            <text fg={palette().accentInfo} wrapMode="none">
              {`${tr(locale(), "Merge", "合并策略")}: ${getMergeStrategyLabel(props.controller.mergeStrategy(), locale())}`}
            </text>
          </box>
        </box>
        <box flexDirection="row" gap={1} flexWrap="wrap">
          <For each={getFloorConversionActions(locale())}>
            {(action) => (
              <box
                id={`opentrope-convert-${action.kind}`}
                backgroundColor={palette().bgBadge}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => props.controller.triggerConversion(action.kind)}
              >
                <text fg={palette().accentWrite} attributes={TextAttributes.BOLD} wrapMode="none">
                  {`[${action.label}]`}
                </text>
              </box>
            )}
          </For>
        </box>
      </box>
    </box>
  )
}
