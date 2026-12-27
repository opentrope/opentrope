import type { MergeBranchStrategyInput } from "@opencode/client/opentrope"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import {
  buildBranchDagLayout,
  computeDagCanvasGeometry,
  computeDagRailGeometry,
  formatDagTimestamp,
  formatVariableDiffList,
  laneToneIndex,
  type DagBranchFilter,
  type DagLayoutNode,
  type DagViewMode,
} from "./branch-dag-layout"
import { useStoryRuntime } from "./runtime"

export interface BranchDagViewProps {
  readonly session: MountedSession
  readonly compact?: boolean
  readonly fullScreen?: boolean
  readonly hideExpandAction?: boolean
  readonly onExpand?: () => void
  readonly onToggleFullScreen?: () => void
}

type PendingDagAction =
  | { readonly kind: "none" }
  | { readonly kind: "fork"; readonly branchName: string }
  | { readonly kind: "rollback" }
  | { readonly kind: "merge"; readonly strategy: MergeBranchStrategyInput }

interface DagFeedback {
  readonly tone: "success" | "error"
  readonly message: string
}

export function BranchDagView(props: BranchDagViewProps) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [viewModeOverride, setViewModeOverride] = createSignal<DagViewMode>("auto")
  const [branchFilter, setBranchFilter] = createSignal<DagBranchFilter>("all")
  const [selectedNodeId, setSelectedNodeId] = createSignal<string | undefined>()
  const [pendingAction, setPendingAction] = createSignal<PendingDagAction>({ kind: "none" })
  const [busy, setBusy] = createSignal(false)
  const [feedback, setFeedback] = createSignal<DagFeedback | undefined>()

  const layout = createMemo(() =>
    buildBranchDagLayout(runtime.data.branches, {
      viewMode: viewModeOverride(),
      activeStoryMode: runtime.activeMode(),
      branchFilter: branchFilter(),
    }),
  )

  const canvasGeometry = createMemo(() => computeDagCanvasGeometry(layout()))
  const railGeometry = createMemo(() => computeDagRailGeometry(layout()))

  const branches = createMemo(() => runtime.data.branches?.branches ?? [])
  const activeBranchId = createMemo(() => layout().activeBranchId)

  const activeBranchName = createMemo(
    () => branches().find((item) => item.id === activeBranchId())?.name ?? activeBranchId(),
  )

  const forkAction = createMemo(() => {
    const action = pendingAction()

    return action.kind === "fork" ? action : undefined
  })

  const mergeAction = createMemo(() => {
    const action = pendingAction()

    return action.kind === "merge" ? action : undefined
  })

  const selectedNode = createMemo<DagLayoutNode | undefined>(() => {
    const nodes = layout().nodes

    if (nodes.length === 0) return undefined

    const currentId = selectedNodeId()

    if (currentId) {
      const matched = nodes.find((item) => item.nodeId === currentId)

      if (matched) return matched
    }

    return nodes.find((item) => item.isActiveHead) ?? nodes[nodes.length - 1]
  })

  const selectedBranchRecord = createMemo(() => {
    const node = selectedNode()

    if (!node) return undefined

    return branches().find((item) => item.id === node.branchId)
  })

  const formattedDiffs = createMemo(() => {
    const node = selectedNode()

    if (!node) return undefined

    return formatVariableDiffList(node.variableDiffs, {
      truncated: node.variableDiffsTruncated,
      totalCount: node.totalVariableDiffCount,
    })
  })

  const selectNode = (nodeId: string) => {
    setSelectedNodeId(nodeId)
    setPendingAction({ kind: "none" })
    setFeedback(undefined)
  }

  const nodeKindLabel = (node: DagLayoutNode): string => {
    switch (node.kind) {
      case "chapter":
        return runtime.t("branchDag.kind.chapter")
      case "floor":
        return runtime.t("branchDag.kind.floor")
      case "merge":
        return runtime.t("branchDag.kind.merge")
      case "init":
        return runtime.t("branchDag.kind.init")
      default:
        return runtime.t("branchDag.kind.checkpoint")
    }
  }

  const nodeIndexBadge = (node: DagLayoutNode): string => {
    if (node.kind === "chapter") {
      return runtime.t("branchDag.chapterLabel", { num: node.chapterNumber ?? node.floorIndex })
    }

    if (node.kind === "floor") {
      return runtime.t("branchDag.floorLabel", { num: node.floorIndex })
    }

    return nodeKindLabel(node)
  }

  const nodeTargetSummary = (node: DagLayoutNode): string => {
    if (node.kind === "chapter") {
      return `${nodeIndexBadge(node)} ${node.title}`
    }

    if (node.kind === "floor") {
      return `${nodeIndexBadge(node)} (${node.speaker ?? node.role ?? "floor"})`
    }

    return `${nodeKindLabel(node)} #${node.snapshotId.slice(0, 7)}`
  }

  const reportSuccess = (message: string) => {
    setFeedback({ tone: "success", message })
    ctx.toast.show({ variant: "success", title: message })
  }

  const reportFailure = (cause: Error | string) => {
    const message = cause instanceof Error ? cause.message : cause

    setFeedback({ tone: "error", message })
    ctx.toast.show({ variant: "error", title: runtime.t("common.requestFailed"), description: message })
  }

  const refreshDag = async () => {
    setBusy(true)
    await Promise.all([runtime.refreshBranches(), runtime.refreshState()]).finally(() => setBusy(false))
  }

  const handleSwitchBranch = async (node: DagLayoutNode) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .switchBranch({ dir: props.session.directory, branchId: node.branchId })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        setPendingAction({ kind: "none" })
        reportSuccess(runtime.t("branchDag.feedback.switched", { branch: res.branch.name }))
      })
      .catch((cause) => reportFailure(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleConfirmFork = async (node: DagLayoutNode, branchName: string) => {
    const api = runtime.client()
    const trimmed = branchName.trim()

    if (!api || !trimmed) return
    setBusy(true)

    await api
      .forkBranch({
        dir: props.session.directory,
        fromBranchId: node.branchId,
        fromSnapshotId: node.snapshotId,
        branchName: trimmed,
        mode: layout().resolvedMode,
      })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        setPendingAction({ kind: "none" })

        if (res.branch.headSnapshotId) setSelectedNodeId(res.branch.headSnapshotId)
        reportSuccess(runtime.t("branchDag.feedback.forked", { branch: res.branch.name }))
      })
      .catch((cause) => reportFailure(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleConfirmRollback = async (node: DagLayoutNode) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .rollbackBranch({
        dir: props.session.directory,
        branchId: node.branchId,
        targetSnapshotId: node.snapshotId,
      })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        setPendingAction({ kind: "none" })
        setSelectedNodeId(res.headSnapshotId)
        reportSuccess(
          runtime.t("branchDag.feedback.rolledBack", {
            branch: node.branchName,
            target: nodeTargetSummary(node),
          }),
        )
      })
      .catch((cause) => reportFailure(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleConfirmMerge = async (node: DagLayoutNode, strategy: MergeBranchStrategyInput) => {
    const api = runtime.client()

    if (!api || node.isMainBranch) return
    setBusy(true)

    await api
      .mergeBranch({
        dir: props.session.directory,
        branchId: node.branchId,
        strategy,
      })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        setPendingAction({ kind: "none" })

        if (!res.merged) {
          reportFailure(
            runtime.t("branchDag.feedback.mergeConflicts", {
              count: res.conflicts.length,
              branch: node.branchName,
            }),
          )

          return
        }

        setSelectedNodeId(res.newSnapshotId)
        reportSuccess(
          runtime.t("branchDag.feedback.merged", {
            branch: node.branchName,
            count: res.mergedPaths.length,
          }),
        )
      })
      .catch((cause) => reportFailure(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleSwipe = async (node: DagLayoutNode, delta: number) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .swipeFloor({
        dir: props.session.directory,
        branchId: node.branchId,
        nodeId: node.nodeId,
        delta,
      })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        reportSuccess(
          runtime.t("branchDag.feedback.swiped", {
            current: res.floor.activeSwipeIndex + 1,
            total: res.floor.swipes.length,
          }),
        )
      })
      .catch((cause) => reportFailure(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleCanvasKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && pendingAction().kind !== "none") {
      event.preventDefault()
      event.stopPropagation()
      setPendingAction({ kind: "none" })

      return
    }

    const nodes = layout().nodes

    if (nodes.length === 0) return

    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault()
      const currentIdx = nodes.findIndex((item) => item.nodeId === selectedNode()?.nodeId)
      const next = nodes[Math.min(nodes.length - 1, currentIdx + 1)]

      if (next) selectNode(next.nodeId)

      return
    }

    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault()
      const currentIdx = nodes.findIndex((item) => item.nodeId === selectedNode()?.nodeId)
      const prev = nodes[Math.max(0, currentIdx - 1)]

      if (prev) selectNode(prev.nodeId)
    }
  }

  const renderNodeCardBody = (node: DagLayoutNode, compactCard: boolean) => (
    <>
      <div data-slot="story-dag-node-top">
        <span data-slot="story-badge" data-tone={node.isActiveBranch ? "accent" : undefined}>
          {nodeIndexBadge(node)}
        </span>

        <Show when={node.kind === "floor" && node.speaker}>
          <span class="font-medium truncate">{node.speaker}</span>
        </Show>

        <Show when={node.kind === "floor" && node.role && !compactCard}>
          <span data-slot="story-badge">{node.role}</span>
        </Show>

        <Show when={node.swipes.length > 1}>
          <span data-slot="story-badge" data-tone="accent">
            {runtime.t("branchDag.swipeBadge", {
              current: node.activeSwipeIndex + 1,
              total: node.swipes.length,
            })}
          </span>
        </Show>

        <Show when={node.isActiveHead}>
          <span data-slot="story-badge" data-tone="success">
            {runtime.t("branchDag.headBadge")}
          </span>
        </Show>

        <Show when={node.totalVariableDiffCount > 0}>
          <span data-slot="story-badge" data-tone="warning">
            {runtime.t("branchDag.diffCountBadge", { count: node.totalVariableDiffCount })}
          </span>
        </Show>
      </div>

      <Show
        when={node.kind === "floor"}
        fallback={
          <div data-slot="story-dag-node-title" class="truncate">
            {node.title}
          </div>
        }
      >
        <div data-slot="story-dag-node-excerpt" class="truncate">
          {node.excerpt || node.title}
        </div>
      </Show>

      <div data-slot="story-dag-node-meta">
        <span data-slot="story-dag-branch-pill" data-lane-tone={laneToneIndex(node.lane)}>
          {node.branchName}
        </span>

        <Show when={node.kind === "chapter" && node.charCount !== undefined}>
          <span class="text-12-regular text-v2-text-text-muted tabular-nums">
            {runtime.t("branchDag.charCount", { count: node.charCount ?? 0 })}
          </span>
        </Show>

        <Show when={node.isForkOrigin}>
          <span data-slot="story-badge">{runtime.t("branchDag.forkOriginBadge")}</span>
        </Show>

        <Show when={node.isMergeTarget}>
          <span data-slot="story-badge" data-tone="accent">
            {runtime.t("branchDag.mergedBadge")}
          </span>
        </Show>
      </div>
    </>
  )

  const renderEmptyState = () => {
    const current = layout()
    const otherMode = current.resolvedMode === "write" ? "tavern" : "write"
    const hasOtherNodes = otherMode === "write" ? current.hasWriteNodes : current.hasTavernNodes

    return (
      <div data-slot="story-dag-empty">
        <ui.Icon name="branch" size="small" />
        <div class="text-12-regular text-v2-text-text-muted">
          {current.resolvedMode === "write"
            ? runtime.t("branchDag.emptyWrite")
            : runtime.t("branchDag.emptyTavern")}
        </div>
        <Show when={hasOtherNodes}>
          <div class="flex flex-col items-center gap-2">
            <span class="text-12-regular text-v2-text-text-accent">
              {runtime.t("branchDag.emptyHintSwitchMode", {
                otherMode:
                  otherMode === "write"
                    ? runtime.t("branchDag.modeWriteShort")
                    : runtime.t("branchDag.modeTavernShort"),
              })}
            </span>
            <ui.Button size="small" variant="neutral" onClick={() => setViewModeOverride(otherMode)}>
              {otherMode === "write" ? runtime.t("branchDag.modeWrite") : runtime.t("branchDag.modeTavern")}
            </ui.Button>
          </div>
        </Show>
      </div>
    )
  }

  const renderDetailPane = () => (
    <div data-slot="story-dag-detail" data-scrollable>
      <Show
        when={selectedNode()}
        fallback={
          <div class="text-12-regular text-v2-text-text-muted">{runtime.t("branchDag.selectNodeHint")}</div>
        }
      >
        {(node) => {
          const branchInfo = () => selectedBranchRecord()
          const isMergedBranch = () => branchInfo()?.status === "merged"
          const activeSwipeText = () => node().swipes[node().activeSwipeIndex] ?? ""

          return (
            <>
              {/* Metadata Header */}
              <div data-slot="story-card">
                <div data-slot="story-row">
                  <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span data-slot="story-badge" data-tone="accent">
                      {nodeIndexBadge(node())}
                    </span>
                    <span data-slot="story-dag-branch-pill" data-lane-tone={laneToneIndex(node().lane)}>
                      {node().branchName}
                    </span>
                    <Show when={node().isActiveHead}>
                      <span data-slot="story-badge" data-tone="success">
                        {runtime.t("branchDag.headBadge")}
                      </span>
                    </Show>
                    <Show when={isMergedBranch()}>
                      <span data-slot="story-badge">{runtime.t("branchDag.mergedBadge")}</span>
                    </Show>
                  </div>
                  <span data-slot="story-mono" class="text-v2-text-text-muted shrink-0">
                    #{node().snapshotId.slice(0, 7)}
                  </span>
                </div>

                <div class="font-medium break-words">
                  {node().kind === "floor"
                    ? `${node().speaker ?? node().title}${node().role ? ` (${node().role})` : ""}`
                    : node().title}
                </div>

                <div class="flex flex-wrap items-center gap-2 text-12-regular text-v2-text-text-muted">
                  <Show when={formatDagTimestamp(node().timestamp)}>
                    {(ts) => <span class="tabular-nums">{ts()}</span>}
                  </Show>
                  <Show when={node().charCount !== undefined}>
                    <span class="tabular-nums">
                      {runtime.t("branchDag.charCount", { count: node().charCount ?? 0 })}
                    </span>
                  </Show>
                  <span title={runtime.t("branchDag.detail.snapshot", { id: node().snapshotId })}>
                    {nodeKindLabel(node())}
                  </span>
                </div>

                <Show when={node().summaryNote}>
                  {(note) => (
                    <div class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("branchDag.detail.summaryNote")}: {note()}
                    </div>
                  )}
                </Show>

                {/* Tavern Swipe Switcher & Preview */}
                <Show when={node().swipes.length > 0}>
                  <div class="flex flex-col gap-1.5">
                    <Show when={node().swipes.length > 1}>
                      <div data-slot="story-row">
                        <span class="text-12-medium text-v2-text-text-muted">
                          {runtime.t("branchDag.detail.swipes")}
                        </span>
                        <div class="flex items-center gap-1">
                          <ui.Button
                            size="small"
                            variant="neutral"
                            icon="chevron-left"
                            disabled={busy()}
                            onClick={() => void handleSwipe(node(), -1)}
                          >
                            {runtime.t("branchDag.detail.swipePrev")}
                          </ui.Button>
                          <span class="text-12-regular tabular-nums text-v2-text-text-muted px-1">
                            {runtime.t("branchDag.swipeBadge", {
                              current: node().activeSwipeIndex + 1,
                              total: node().swipes.length,
                            })}
                          </span>
                          <ui.Button
                            size="small"
                            variant="neutral"
                            icon="chevron-right"
                            disabled={busy()}
                            onClick={() => void handleSwipe(node(), 1)}
                          >
                            {runtime.t("branchDag.detail.swipeNext")}
                          </ui.Button>
                        </div>
                      </div>
                    </Show>

                    <Show when={activeSwipeText()}>
                      <div data-slot="story-dag-preview">{activeSwipeText().slice(0, 600)}</div>
                    </Show>
                  </div>
                </Show>
              </div>

              {/* Variable Diff vs Parent Node */}
              <div data-slot="story-card">
                <div data-slot="story-row">
                  <span class="font-medium">{runtime.t("branchDag.detail.diffsHeading")}</span>
                  <span
                    data-slot="story-badge"
                    data-tone={(formattedDiffs()?.totalCount ?? 0) > 0 ? "warning" : undefined}
                  >
                    {runtime.t("branchDag.diffCountBadge", { count: formattedDiffs()?.totalCount ?? 0 })}
                  </span>
                </div>

                <Show
                  when={(formattedDiffs()?.entries.length ?? 0) > 0}
                  fallback={
                    <div class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("branchDag.detail.diffsEmpty")}
                    </div>
                  }
                >
                  <div class="flex flex-col gap-1">
                    <For each={formattedDiffs()?.entries ?? []}>
                      {(diff) => (
                        <div data-slot="story-dag-diff-row" data-diff-op={diff.op}>
                          <span data-slot="story-dag-diff-symbol">{diff.symbol}</span>
                          <span data-slot="story-mono" class="font-medium break-all">
                            {diff.path}
                          </span>
                          <span class="text-v2-text-text-muted">:</span>
                          <Switch>
                            <Match when={diff.op === "add"}>
                              <span data-slot="story-mono" class="break-all">
                                {diff.afterText}
                              </span>
                            </Match>
                            <Match when={diff.op === "remove"}>
                              <span data-slot="story-mono" class="break-all">
                                {diff.beforeText}
                              </span>
                            </Match>
                            <Match when={diff.op === "replace"}>
                              <span data-slot="story-mono" class="break-all">
                                {diff.beforeText} → {diff.afterText}
                              </span>
                            </Match>
                          </Switch>
                        </div>
                      )}
                    </For>
                  </div>

                  <Show when={formattedDiffs()?.truncated}>
                    <div class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("branchDag.detail.diffsTruncated", {
                        shown: formattedDiffs()?.shownCount ?? 0,
                        total: formattedDiffs()?.totalCount ?? 0,
                        omitted: formattedDiffs()?.omittedCount ?? 0,
                      })}
                    </div>
                  </Show>
                </Show>
              </div>

              {/* Node Actions */}
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("branchDag.detail.actionsHeading")}</div>

                <Show when={feedback()}>
                  {(notice) => (
                    <div data-slot="story-dag-feedback" data-tone={notice().tone} role="status">
                      {notice().message}
                    </div>
                  )}
                </Show>

                <div class="flex flex-wrap gap-1.5">
                  <Show when={node().branchId !== activeBranchId()}>
                    <ui.Button
                      size="small"
                      variant="contrast"
                      icon="branch"
                      disabled={busy()}
                      onClick={() => void handleSwitchBranch(node())}
                    >
                      {runtime.t("branchDag.action.switchBranch")}
                    </ui.Button>
                  </Show>

                  <ui.Button
                    size="small"
                    variant="neutral"
                    icon="fork"
                    disabled={busy()}
                    onClick={() => setPendingAction({ kind: "fork", branchName: "" })}
                  >
                    {runtime.t("branchDag.action.forkHere")}
                  </ui.Button>

                  <ui.Tooltip
                    value={
                      node().isBranchHead
                        ? runtime.t("branchDag.action.rollbackAlreadyHead")
                        : runtime.t("branchDag.action.rollbackHere")
                    }
                  >
                    <ui.Button
                      size="small"
                      variant="neutral"
                      icon="outline-undo"
                      disabled={busy() || node().isBranchHead}
                      onClick={() => setPendingAction({ kind: "rollback" })}
                    >
                      {runtime.t("branchDag.action.rollbackHere")}
                    </ui.Button>
                  </ui.Tooltip>

                  <Show when={!node().isMainBranch}>
                    <ui.Tooltip
                      value={
                        isMergedBranch()
                          ? runtime.t("branchDag.action.mergeAlreadyMerged")
                          : runtime.t("branchDag.action.mergeIntoMain")
                      }
                    >
                      <ui.Button
                        size="small"
                        variant="neutral"
                        icon="check"
                        disabled={busy() || isMergedBranch()}
                        onClick={() => setPendingAction({ kind: "merge", strategy: "three_way" })}
                      >
                        {runtime.t("branchDag.action.mergeIntoMain")}
                      </ui.Button>
                    </ui.Tooltip>
                  </Show>
                </div>

                {/* Inline Fork Prompt */}
                <Show when={forkAction()}>
                  {(action) => (
                    <div data-slot="story-dag-inline-confirm" data-tone="info">
                      <ui.TextInput
                        label={runtime.t("branchDag.action.forkLabel")}
                        placeholder={runtime.t("branchDag.action.forkPlaceholder")}
                        value={action().branchName}
                        onInput={(value) => setPendingAction({ kind: "fork", branchName: value })}
                        onSubmit={() => void handleConfirmFork(node(), action().branchName)}
                      />
                      <div class="flex items-center gap-1.5">
                        <ui.Button
                          size="small"
                          variant="contrast"
                          icon="fork"
                          busy={busy()}
                          disabled={!action().branchName.trim()}
                          onClick={() => void handleConfirmFork(node(), action().branchName)}
                        >
                          {runtime.t("branchDag.action.forkConfirm")}
                        </ui.Button>
                        <ui.Button
                          size="small"
                          variant="ghost"
                          disabled={busy()}
                          onClick={() => setPendingAction({ kind: "none" })}
                        >
                          {runtime.t("common.cancel")}
                        </ui.Button>
                      </div>
                    </div>
                  )}
                </Show>

                {/* Inline Two-Step Rollback Confirmation */}
                <Show when={pendingAction().kind === "rollback"}>
                  <div data-slot="story-dag-inline-confirm" data-tone="danger" role="alert">
                    <div class="flex items-start gap-1.5 text-12-regular">
                      <ui.Icon name="warning" size="small" />
                      <span>
                        {runtime.t("branchDag.action.rollbackConfirmBody", {
                          branch: node().branchName,
                          target: nodeTargetSummary(node()),
                        })}
                      </span>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <ui.Button
                        size="small"
                        variant="danger"
                        icon="outline-undo"
                        busy={busy()}
                        onClick={() => void handleConfirmRollback(node())}
                      >
                        {runtime.t("branchDag.action.rollbackConfirmButton")}
                      </ui.Button>
                      <ui.Button
                        size="small"
                        variant="ghost"
                        disabled={busy()}
                        onClick={() => setPendingAction({ kind: "none" })}
                      >
                        {runtime.t("common.cancel")}
                      </ui.Button>
                    </div>
                  </div>
                </Show>

                {/* Inline Two-Step Merge Confirmation + Strategy Picker */}
                <Show when={mergeAction()}>
                  {(action) => (
                    <div data-slot="story-dag-inline-confirm" data-tone="warning" role="alert">
                      <div class="text-12-regular">
                        {runtime.t("branchDag.action.mergeConfirmBody", { branch: node().branchName })}
                      </div>
                      <ui.Select<MergeBranchStrategyInput>
                        label={runtime.t("branchDag.action.mergeStrategyLabel")}
                        options={[
                          { value: "three_way", label: runtime.t("branchDag.action.mergeStrategyThreeWay") },
                          {
                            value: "prefer_branch",
                            label: runtime.t("branchDag.action.mergeStrategyPreferBranch"),
                          },
                          { value: "prefer_main", label: runtime.t("branchDag.action.mergeStrategyPreferMain") },
                          { value: "manual", label: runtime.t("branchDag.action.mergeStrategyManual") },
                        ]}
                        value={action().strategy}
                        onChange={(strategy) => setPendingAction({ kind: "merge", strategy })}
                      />
                      <div class="flex items-center gap-1.5">
                        <ui.Button
                          size="small"
                          variant="contrast"
                          icon="check"
                          busy={busy()}
                          onClick={() => void handleConfirmMerge(node(), action().strategy)}
                        >
                          {runtime.t("branchDag.action.mergeConfirmButton")}
                        </ui.Button>
                        <ui.Button
                          size="small"
                          variant="ghost"
                          disabled={busy()}
                          onClick={() => setPendingAction({ kind: "none" })}
                        >
                          {runtime.t("common.cancel")}
                        </ui.Button>
                      </div>
                    </div>
                  )}
                </Show>
              </div>
            </>
          )
        }}
      </Show>
    </div>
  )

  return (
    <div
      data-component="story-branch-dag"
      data-compact={props.compact ? "true" : "false"}
      onKeyDown={handleCanvasKeyDown}
    >
      {/* Top Toolbar */}
      <div data-slot="story-dag-toolbar">
        <div class="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
          <span data-slot="story-badge" data-tone="accent" data-wide="true">
            {runtime.t("branchDag.activeBranchBadge", { branch: activeBranchName() })}
          </span>

          <span data-slot="story-badge" data-wide="true">
            {runtime.t("branchDag.summaryCounts", {
              branches: Math.max(branches().length, layout().laneCount),
              nodes: layout().nodes.length,
            })}
          </span>

          <div data-slot="story-mode-group" role="group">
            <button
              type="button"
              data-slot="story-mode-btn"
              data-active={branchFilter() === "all" ? "true" : "false"}
              onClick={() => setBranchFilter("all")}
            >
              {runtime.t("branchDag.filterAll")}
            </button>
            <button
              type="button"
              data-slot="story-mode-btn"
              data-active={branchFilter() === "active" ? "true" : "false"}
              onClick={() => setBranchFilter("active")}
            >
              {runtime.t("branchDag.filterActive")}
            </button>
          </div>

          <div data-slot="story-mode-group" role="group">
            <button
              type="button"
              data-slot="story-mode-btn"
              data-active={layout().resolvedMode === "write" ? "true" : "false"}
              onClick={() => setViewModeOverride("write")}
            >
              {props.compact ? runtime.t("branchDag.modeWriteShort") : runtime.t("branchDag.modeWrite")}
            </button>
            <button
              type="button"
              data-slot="story-mode-btn"
              data-active={layout().resolvedMode === "tavern" ? "true" : "false"}
              onClick={() => setViewModeOverride("tavern")}
            >
              {props.compact ? runtime.t("branchDag.modeTavernShort") : runtime.t("branchDag.modeTavern")}
            </button>
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <ui.Tooltip value={runtime.t("common.refresh")}>
            <ui.IconButton
              icon="refresh"
              size="small"
              label={runtime.t("common.refresh")}
              disabled={busy()}
              onClick={() => void refreshDag()}
            />
          </ui.Tooltip>

          <Show when={props.compact && props.onExpand && !props.hideExpandAction}>
            <ui.Tooltip value={runtime.t("branchDag.expandWideTooltip")}>
              <ui.IconButton
                icon="expand"
                size="small"
                variant="neutral"
                label={runtime.t("branchDag.expandWideTooltip")}
                onClick={() => props.onExpand?.()}
              />
            </ui.Tooltip>
          </Show>

          <Show when={!props.compact && props.onToggleFullScreen}>
            <ui.Tooltip
              value={
                props.fullScreen
                  ? runtime.t("branchDag.fullscreenExit")
                  : runtime.t("branchDag.fullscreenEnter")
              }
            >
              <ui.IconButton
                icon={props.fullScreen ? "collapse" : "expand"}
                size="small"
                variant="neutral"
                label={
                  props.fullScreen
                    ? runtime.t("branchDag.fullscreenExit")
                    : runtime.t("branchDag.fullscreenEnter")
                }
                onClick={() => props.onToggleFullScreen?.()}
              />
            </ui.Tooltip>
          </Show>
        </div>
      </div>

      {/* Main Content: Compact Stacked vs Wide Split */}
      <Show
        when={props.compact}
        fallback={
          <div data-slot="story-dag-split">
            <div data-slot="story-dag-canvas-pane" data-scrollable>
              <Show when={layout().nodes.length > 0} fallback={renderEmptyState()}>
                <div
                  data-slot="story-dag-lane-header"
                  style={{
                    width: `${canvasGeometry().width}px`,
                    "padding-left": `${canvasGeometry().paddingX}px`,
                    "padding-right": `${canvasGeometry().paddingX}px`,
                    gap: `${canvasGeometry().columnGap}px`,
                  }}
                >
                  <For each={layout().lanes}>
                    {(laneInfo) => (
                      <div
                        data-slot="story-dag-lane-col-head"
                        data-lane-tone={laneToneIndex(laneInfo.lane)}
                        data-active={laneInfo.isActive ? "true" : "false"}
                        style={{ width: `${canvasGeometry().columnWidth}px` }}
                      >
                        <span class="truncate font-medium">{laneInfo.branchName}</span>
                        <span class="text-12-regular text-v2-text-text-muted tabular-nums">
                          ({laneInfo.nodeCount})
                        </span>
                      </div>
                    )}
                  </For>
                </div>

                <div
                  data-slot="story-dag-canvas"
                  style={{
                    width: `${canvasGeometry().width}px`,
                    height: `${canvasGeometry().height}px`,
                  }}
                >
                  <svg
                    data-slot="story-dag-svg"
                    width={canvasGeometry().width}
                    height={canvasGeometry().height}
                    viewBox={`0 0 ${canvasGeometry().width} ${canvasGeometry().height}`}
                    aria-hidden="true"
                  >
                    <For each={canvasGeometry().edgePaths}>
                      {(edge) => (
                        <g>
                          <path
                            d={edge.path}
                            data-slot="story-dag-edge"
                            data-edge-kind={edge.kind}
                            data-lane-tone={edge.laneTone}
                          />
                          <circle
                            cx={edge.endX}
                            cy={edge.endY}
                            r={edge.kind === "merge" ? 4 : 3}
                            data-slot="story-dag-edge-dot"
                            data-edge-kind={edge.kind}
                            data-lane-tone={edge.laneTone}
                          />
                        </g>
                      )}
                    </For>
                  </svg>

                  <For each={layout().nodes}>
                    {(node) => {
                      const rect = () => canvasGeometry().nodeRects[node.nodeId]

                      return (
                        <Show when={rect()}>
                          {(box) => (
                            <button
                              type="button"
                              data-slot="story-dag-node"
                              data-selected={selectedNode()?.nodeId === node.nodeId ? "true" : "false"}
                              data-active-head={node.isActiveHead ? "true" : "false"}
                              data-branch-head={node.isBranchHead ? "true" : "false"}
                              data-node-kind={node.kind}
                              data-lane-tone={laneToneIndex(node.lane)}
                              style={{
                                left: `${box().x}px`,
                                top: `${box().y}px`,
                                width: `${box().width}px`,
                                height: `${box().height}px`,
                              }}
                              onClick={() => selectNode(node.nodeId)}
                            >
                              {renderNodeCardBody(node, false)}
                            </button>
                          )}
                        </Show>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </div>

            {renderDetailPane()}
          </div>
        }
      >
        <div data-slot="story-dag-compact-stack">
          <div data-slot="story-dag-rail-wrap" data-scrollable>
            <Show when={layout().nodes.length > 0} fallback={renderEmptyState()}>
              <div
                data-slot="story-dag-rail-stage"
                style={{ height: `${railGeometry().height}px` }}
              >
                <svg
                  data-slot="story-dag-rail-svg"
                  width={railGeometry().railWidth}
                  height={railGeometry().height}
                  viewBox={`0 0 ${railGeometry().railWidth} ${railGeometry().height}`}
                  aria-hidden="true"
                >
                  <For each={railGeometry().edgePaths}>
                    {(edge) => (
                      <path
                        d={edge.path}
                        data-slot="story-dag-edge"
                        data-edge-kind={edge.kind}
                        data-lane-tone={edge.laneTone}
                      />
                    )}
                  </For>

                  <For each={layout().nodes}>
                    {(node) => {
                      const center = () => railGeometry().nodeCenters[node.nodeId]

                      return (
                        <Show when={center()}>
                          {(pt) => (
                            <circle
                              cx={pt().x}
                              cy={pt().y}
                              r={node.isActiveHead || selectedNode()?.nodeId === node.nodeId ? 5.5 : 4}
                              data-slot="story-dag-rail-dot"
                              data-selected={selectedNode()?.nodeId === node.nodeId ? "true" : "false"}
                              data-active-head={node.isActiveHead ? "true" : "false"}
                              data-lane-tone={laneToneIndex(node.lane)}
                            />
                          )}
                        </Show>
                      )
                    }}
                  </For>
                </svg>

                <div
                  data-slot="story-dag-rail-cards"
                  style={{
                    "padding-left": `${railGeometry().railWidth + 6}px`,
                    "padding-top": `${railGeometry().paddingTop}px`,
                    gap: `${railGeometry().rowGap}px`,
                  }}
                >
                  <For each={layout().nodes}>
                    {(node) => (
                      <button
                        type="button"
                        data-slot="story-dag-rail-card"
                        data-selected={selectedNode()?.nodeId === node.nodeId ? "true" : "false"}
                        data-active-head={node.isActiveHead ? "true" : "false"}
                        data-node-kind={node.kind}
                        data-lane-tone={laneToneIndex(node.lane)}
                        style={{ height: `${railGeometry().rowHeight}px` }}
                        onClick={() => selectNode(node.nodeId)}
                      >
                        {renderNodeCardBody(node, true)}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>

          {renderDetailPane()}
        </div>
      </Show>
    </div>
  )
}
