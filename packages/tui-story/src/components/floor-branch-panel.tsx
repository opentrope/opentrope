/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Floor/Message Log & Branch Panel:
// Lists branches & chapter snapshots, ◀ 1/3 ▶ swipe navigation, rollback confirmation,
// P1-5 model confirmation step before Distill / Polish, and full keyboard navigation.

import { For, Show, createEffect, createMemo, createSignal } from "solid-js"
import { TextAttributes, type BoxRenderable } from "@opentui/core"
import { useKeyboard, useRenderer } from "@opentui/solid"
import { getFloorConversionActions, type FloorBranchController } from "../floor-branch-model"
import { getMergeStrategyLabel, tr } from "../i18n"
import {
  consumeKeyEvent,
  hasCommandModifier,
  isKeyAlreadyHandled,
  shouldHandlePanelKeyboard,
} from "../keyboard"
import { resolveStoryTheme, type StoryThemePalette } from "../theme"
import type { StoryLocale, VariableMergeStrategy } from "../types"

export interface FloorBranchPanelProps {
  readonly controller: FloorBranchController
  readonly theme?: Partial<StoryThemePalette>
  readonly compact?: boolean
  readonly maxFloors?: number
  readonly locale?: StoryLocale
  readonly focused?: boolean
  readonly keyboardEnabled?: boolean
}

const MERGE_STRATEGIES: readonly VariableMergeStrategy[] = ["deep_merge", "overwrite", "patch_only"]

export function FloorBranchPanel(props: FloorBranchPanelProps) {
  const renderer = useRenderer()
  const locale = () => props.locale ?? props.controller.locale() ?? "en"
  createEffect(() => {
    if (props.locale) props.controller.setLocale(props.locale)
  })
  const palette = createMemo(() => resolveStoryTheme(props.theme))
  const visibleFloors = createMemo(() => {
    const all = props.controller.floors()
    return props.maxFloors ? all.slice(-props.maxFloors) : all
  })

  const [focusSection, setFocusSection] = createSignal<"floors" | "branches">(
    props.controller.floors().length > 0 ? "floors" : "branches",
  )
  const [branchCursor, setBranchCursor] = createSignal<number>(
    Math.max(0, props.controller.branches().findIndex((b) => b.id === props.controller.activeBranchId())),
  )

  createEffect(() => {
    const list = props.controller.branches()
    const floorCount = visibleFloors().length
    if (floorCount === 0 && list.length > 0) {
      setFocusSection("branches")
    }
    if (branchCursor() >= list.length) {
      setBranchCursor(Math.max(0, list.length - 1))
    }
  })

  let containerBox: BoxRenderable | undefined

  const cycleStrategy = () => {
    const curr = props.controller.mergeStrategy()
    const next = MERGE_STRATEGIES[(MERGE_STRATEGIES.indexOf(curr) + 1) % MERGE_STRATEGIES.length]
    props.controller.setMergeStrategy(next)
  }

  const pendingConfirmModel = createMemo(() => {
    const kind = props.controller.pendingConversion()
    if (kind === "extract_outline") return props.controller.resolvedDistillModel()
    if (kind === "polish_chapter") return props.controller.resolvedPolishModel()
    return null
  })

  const pendingConfirmPrompt = createMemo(() => {
    const kind = props.controller.pendingConversion()
    const l = locale()
    if (!kind) return ""
    const model = pendingConfirmModel()
    if (kind === "extract_outline") {
      if (model) {
        return tr(
          l,
          `Distill Outline with planner model: ${model}`,
          `使用策划模型提炼细纲：${model}`,
        )
      }
      return tr(
        l,
        "Distill Outline: No planner model configured — local deterministic rules will run",
        "提炼为细纲：未配置策划模型，将使用本地确定性规则",
      )
    }
    if (model) {
      return tr(
        l,
        `Polish Chapter with main model: ${model}`,
        `使用主写作模型润色收编：${model}`,
      )
    }
    return tr(
      l,
      "Polish Chapter: No main model configured — local deterministic rules will run",
      "润色收编为正文：未配置主写作模型，将使用本地确定性规则",
    )
  })

  useKeyboard((evt) => {
    if (isKeyAlreadyHandled(evt)) return
    const allowed = shouldHandlePanelKeyboard({
      container: containerBox,
      currentFocused: renderer.currentFocusedRenderable,
      explicitEnabled: props.keyboardEnabled ?? props.focused,
    })
    if (!allowed) return

    const key = evt.name.toLowerCase()

    // 1. Active Rollback confirmation banner takes priority
    if (props.controller.pendingRollbackFloor() !== null) {
      if (key === "return" || key === "enter" || key === "y") {
        consumeKeyEvent(evt)
        props.controller.confirmRollback()
        return
      }
      if (key === "escape" || key === "n") {
        consumeKeyEvent(evt)
        props.controller.cancelRollback()
        return
      }
      return
    }

    // 2. Active P1-5 Distill / Polish model confirmation banner takes priority
    if (props.controller.pendingConversion() !== null) {
      if (key === "return" || key === "enter") {
        consumeKeyEvent(evt)
        props.controller.confirmConversion({ useLlm: Boolean(pendingConfirmModel()) })
        return
      }
      if (key === "d") {
        consumeKeyEvent(evt)
        props.controller.confirmConversion({ useLlm: false })
        return
      }
      if (key === "escape") {
        consumeKeyEvent(evt)
        props.controller.cancelConversion()
        return
      }
      return
    }

    if (hasCommandModifier(evt)) return

    const branches = props.controller.branches()
    const floors = visibleFloors()

    if (key === "up" || key === "k") {
      consumeKeyEvent(evt)
      if (focusSection() === "floors") {
        if (props.controller.selectedFloorIndex() > 0) {
          props.controller.moveFloorSelection(-1)
          return
        }
        if (branches.length > 0) {
          const activeIdx = Math.max(0, branches.findIndex((b) => b.id === props.controller.activeBranchId()))
          setBranchCursor(activeIdx)
          setFocusSection("branches")
        }
        return
      }
      setBranchCursor((curr) => Math.max(0, curr - 1))
      return
    }

    if (key === "down" || key === "j") {
      consumeKeyEvent(evt)
      if (focusSection() === "branches") {
        if (branchCursor() < branches.length - 1) {
          setBranchCursor((curr) => curr + 1)
          return
        }
        if (floors.length > 0) {
          setFocusSection("floors")
          props.controller.selectFloorAt(0)
        }
        return
      }
      props.controller.moveFloorSelection(1)
      return
    }

    if (key === "left" || key === "h") {
      consumeKeyEvent(evt)
      if (focusSection() === "branches") {
        setBranchCursor((curr) => Math.max(0, curr - 1))
        return
      }
      props.controller.prevSwipe()
      return
    }

    if (key === "right" || key === "l") {
      consumeKeyEvent(evt)
      if (focusSection() === "branches") {
        setBranchCursor((curr) => Math.min(Math.max(0, branches.length - 1), curr + 1))
        return
      }
      props.controller.nextSwipe()
      return
    }

    if (key === "return" || key === "enter") {
      consumeKeyEvent(evt)
      if (focusSection() === "branches") {
        const target = branches[branchCursor()]
        if (target) {
          props.controller.selectBranch(target.id)
          if (props.controller.floors().length > 0) setFocusSection("floors")
        }
        return
      }
      const selected = props.controller.selectedFloor()
      if (!selected) return
      const range = props.controller.selectedRange()
      if (range && range.fromFloor === selected.floor.floorIndex && range.toFloor === selected.floor.floorIndex) {
        props.controller.clearFloorRange()
        return
      }
      props.controller.selectFloorRange(selected.floor.floorIndex, selected.floor.floorIndex)
      return
    }

    if (key === "f") {
      const snap = props.controller.snapshots().at(-1)
      if (!snap) return
      consumeKeyEvent(evt)
      props.controller.forkFromSnapshot(snap.snapshotId)
      return
    }

    if (key === "r") {
      if (!props.controller.selectedFloor()) return
      consumeKeyEvent(evt)
      props.controller.requestRollback()
      return
    }

    if (key === "d") {
      consumeKeyEvent(evt)
      props.controller.requestConversion("extract_outline")
      return
    }

    if (key === "p") {
      consumeKeyEvent(evt)
      props.controller.requestConversion("polish_chapter")
      return
    }

    if (key === "m") {
      consumeKeyEvent(evt)
      props.controller.requestConversion("merge_variables")
      return
    }

    if (key === "s") {
      consumeKeyEvent(evt)
      cycleStrategy()
    }
  })

  return (
    <box
      id="opentrope-floor-branch-panel"
      ref={(node: BoxRenderable) => {
        containerBox = node
      }}
      flexDirection="column"
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <text fg={palette().textPrimary} attributes={TextAttributes.BOLD} wrapMode="none">
          {tr(locale(), "Floors & Branches", "楼层与分支")}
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

      {/* Branches Selector */}
      <box flexDirection="column" gap={0}>
        <text fg={palette().textMuted} wrapMode="none">
          {tr(locale(), "Branches:", "分支列表：")}
        </text>
        <box flexDirection="row" gap={1} flexWrap="wrap">
          <For each={props.controller.branches()}>
            {(branch, idx) => {
              const active = () => branch.id === props.controller.activeBranchId()
              const cursorHere = () => focusSection() === "branches" && idx() === branchCursor()
              return (
                <box
                  id={`opentrope-branch-chip-${branch.id}`}
                  backgroundColor={
                    active()
                      ? palette().accentTavern
                      : cursorHere()
                        ? palette().bgSelected
                        : palette().bgBadge
                  }
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => {
                    setBranchCursor(idx())
                    props.controller.selectBranch(branch.id)
                  }}
                >
                  <text
                    fg={
                      active()
                        ? palette().textInverted
                        : cursorHere()
                          ? palette().textPrimary
                          : palette().textMuted
                    }
                    attributes={active() || cursorHere() ? TextAttributes.BOLD : 0}
                    wrapMode="none"
                  >
                    {`${cursorHere() ? "▸ " : ""}${branch.isMain ? "★" : "⎇"} ${branch.name}`}
                    <Show when={!props.compact && branch.forkedFromChapter !== undefined}>
                      {tr(
                        locale(),
                        ` (from Ch.${branch.forkedFromChapter})`,
                        `（自第${branch.forkedFromChapter}章）`,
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
              "Mainline Chapter Snapshots (click or press f to Fork):",
              "主线章节快照（点击或按 f 创建试戏分支）：",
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
                    {tr(locale(), `+ Fork Ch.${snap.chapterNumber}`, `+ 从第${snap.chapterNumber}章分叉`)}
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
          flexWrap="wrap"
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
                {tr(locale(), "[Enter: Confirm Rollback]", "[Enter: 确认回滚]")}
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
                {tr(locale(), "[Esc: Cancel]", "[Esc: 取消]")}
              </text>
            </box>
          </box>
        </box>
      </Show>

      {/* P1-5 Model Confirmation Banner before Distill / Polish */}
      <Show when={props.controller.pendingConversion() !== null}>
        <box
          id="opentrope-conversion-confirm"
          flexDirection="column"
          backgroundColor={palette().bgSurface}
          paddingLeft={1}
          paddingRight={1}
          gap={0}
        >
          <text fg={palette().badgeWarn} attributes={TextAttributes.BOLD} wrapMode="none">
            {pendingConfirmPrompt()}
          </text>
          <box flexDirection="row" gap={1} flexWrap="wrap">
            <Show when={pendingConfirmModel()}>
              <box
                id="opentrope-convert-confirm-llm"
                backgroundColor={palette().accentWrite}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => props.controller.confirmConversion({ useLlm: true })}
              >
                <text fg={palette().textInverted} attributes={TextAttributes.BOLD} wrapMode="none">
                  {tr(locale(), "[Enter: LLM]", "[Enter: 模型生成]")}
                </text>
              </box>
            </Show>
            <box
              id="opentrope-convert-confirm-local"
              backgroundColor={pendingConfirmModel() ? palette().bgBadge : palette().accentPlan}
              paddingLeft={1}
              paddingRight={1}
              onMouseUp={() => props.controller.confirmConversion({ useLlm: false })}
            >
              <text
                fg={pendingConfirmModel() ? palette().accentInfo : palette().textInverted}
                attributes={pendingConfirmModel() ? 0 : TextAttributes.BOLD}
                wrapMode="none"
              >
                {pendingConfirmModel()
                  ? tr(locale(), "[D: Local rules]", "[D: 本地规则]")
                  : tr(locale(), "[Enter / D: Local rules]", "[Enter / D: 本地规则执行]")}
              </text>
            </box>
            <box
              id="opentrope-convert-confirm-cancel"
              backgroundColor={palette().bgBadge}
              paddingLeft={1}
              paddingRight={1}
              onMouseUp={() => props.controller.cancelConversion()}
            >
              <text fg={palette().textMuted} wrapMode="none">
                {tr(locale(), "[Esc: Cancel]", "[Esc: 取消]")}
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
              const selected = () => focusSection() === "floors" && idx() === props.controller.selectedFloorIndex()
              return (
                <box
                  id={`opentrope-floor-row-${item.floor.nodeId}`}
                  flexDirection="column"
                  backgroundColor={selected() ? palette().bgSelected : undefined}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => {
                    setFocusSection("floors")
                    props.controller.selectFloorAt(idx())
                  }}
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
                          {"◀"}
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
                          {"▶"}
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
            {tr(locale(), "1-Click Actions:", "一键转化操作：")}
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
                onMouseUp={() => props.controller.requestConversion(action.kind)}
              >
                <text fg={palette().accentWrite} attributes={TextAttributes.BOLD} wrapMode="none">
                  {`[${action.label}]`}
                </text>
              </box>
            )}
          </For>
        </box>
      </box>

      <Show when={!props.compact}>
        <text fg={palette().textMuted} wrapMode="none">
          {tr(
            locale(),
            "Keys: ↑/↓ select · ←/→ swipe · Enter activate · f fork · r rollback · d distill · p polish · m merge",
            "快捷键：↑/↓ 选择 · ←/→ 切换变体 · Enter 确认 · f 分叉 · r 回滚 · d 提炼细纲 · p 润色正文 · m 合并变量",
          )}
        </text>
      </Show>
    </box>
  )
}
