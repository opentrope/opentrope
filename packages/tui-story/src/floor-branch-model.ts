// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Floor/Message Log & Branch Controller: CoW branches, chapter snapshots,
// swipe navigation (< 1/3 >), rollback actions, and 1-click conversion actions.

import { batch, createMemo, createSignal } from "solid-js"
import { degradeRichTextForTerminal } from "./degrader"
import { getFloorConversionCopy, tr } from "./i18n"
import type {
  ChapterSnapshotSummary,
  DegradedTextResult,
  FloorConversionActionKind,
  FloorConversionRequest,
  FloorMessageItem,
  StoryBranchSummary,
  StoryLocale,
  VariableMergeStrategy,
} from "./types"

export interface ConversionActionDescriptor {
  readonly kind: FloorConversionActionKind
  readonly label: string
  readonly shortLabel: string
  readonly description: string
}

export function getFloorConversionActions(locale: StoryLocale = "en"): readonly ConversionActionDescriptor[] {
  return (["extract_outline", "polish_chapter", "merge_variables"] as const).map((kind) => ({
    kind,
    ...getFloorConversionCopy(kind, locale),
  }))
}

export const FLOOR_CONVERSION_ACTIONS: readonly ConversionActionDescriptor[] = getFloorConversionActions("en")

export interface RenderedFloorItem {
  readonly floor: FloorMessageItem
  readonly activeSwipeIndex: number
  readonly swipeCount: number
  readonly swipeBadge: string
  readonly canPrevSwipe: boolean
  readonly canNextSwipe: boolean
  readonly activeRawText: string
  readonly degraded: DegradedTextResult
  readonly previewText: string
  readonly foldedChips: readonly string[]
  readonly inSelectedRange: boolean
}

export function formatSwipeBadge(activeIndex: number, swipeCount: number): string {
  const safeCount = Math.max(1, swipeCount)
  const clamped = Math.max(0, Math.min(activeIndex, safeCount - 1))
  return `< ${clamped + 1}/${safeCount} >`
}

export function clampSwipeIndex(index: number, swipeCount: number, wrap = false): number {
  const safeCount = Math.max(1, swipeCount)
  if (wrap) {
    return ((index % safeCount) + safeCount) % safeCount
  }
  return Math.max(0, Math.min(index, safeCount - 1))
}

export function buildRenderedFloorItem(
  floor: FloorMessageItem,
  selectedRange: { readonly fromFloor: number; readonly toFloor: number } | null,
  maxPreviewLength = 160,
  locale: StoryLocale = "en",
): RenderedFloorItem {
  const swipeCount = Math.max(1, floor.swipes.length)
  const activeSwipeIndex = clampSwipeIndex(floor.activeSwipeIndex, swipeCount)
  const activeRawText = floor.swipes[activeSwipeIndex] ?? ""
  const degraded = degradeRichTextForTerminal(activeRawText, {
    mode: "tavern",
    includeFoldMarkers: false,
    maxSummaryLength: 56,
    locale,
  })

  const singleLine = degraded.text.replace(/\s+/g, " ").trim()
  const previewText =
    singleLine.length > maxPreviewLength
      ? `${singleLine.slice(0, Math.max(1, maxPreviewLength - 1))}…`
      : singleLine ||
        (degraded.foldedBlocks.length > 0
          ? tr(locale, "(Folded status/card blocks only)", "(仅含折叠状态/卡片块)")
          : tr(locale, "(Empty floor)", "(空楼层)"))

  const foldedChips = degraded.foldedBlocks.map((b) => `[${b.title}: ${b.summary}]`)
  const inSelectedRange =
    selectedRange !== null &&
    floor.floorIndex >= Math.min(selectedRange.fromFloor, selectedRange.toFloor) &&
    floor.floorIndex <= Math.max(selectedRange.fromFloor, selectedRange.toFloor)

  return {
    floor,
    activeSwipeIndex,
    swipeCount,
    swipeBadge: formatSwipeBadge(activeSwipeIndex, swipeCount),
    canPrevSwipe: activeSwipeIndex > 0,
    canNextSwipe: activeSwipeIndex < swipeCount - 1,
    activeRawText,
    degraded,
    previewText,
    foldedChips,
    inSelectedRange,
  }
}

export interface FloorBranchControllerOptions {
  readonly initialBranches?: readonly StoryBranchSummary[]
  readonly initialSnapshots?: readonly ChapterSnapshotSummary[]
  readonly initialFloorsByBranch?: Readonly<Record<string, readonly FloorMessageItem[]>>
  readonly initialBranchId?: string
  readonly initialMergeStrategy?: VariableMergeStrategy
  readonly initialLocale?: StoryLocale
  readonly initialResolvedDistillModel?: string | null
  readonly initialResolvedPolishModel?: string | null
  readonly onSwitchBranch?: (branch: StoryBranchSummary) => void
  readonly onForkBranch?: (input: { readonly snapshot: ChapterSnapshotSummary; readonly newBranch: StoryBranchSummary }) => void
  readonly onSwitchSwipe?: (input: { readonly branchId: string; readonly nodeId: string; readonly swipeIndex: number }) => void
  readonly onRollback?: (input: { readonly branchId: string; readonly targetFloorIndex: number; readonly removedCount: number }) => void
  readonly onConversionAction?: (request: FloorConversionRequest) => void
}

export interface FloorBranchHydrationInput {
  readonly branches?: readonly StoryBranchSummary[]
  readonly snapshots?: readonly ChapterSnapshotSummary[]
  readonly floorsByBranch?: Readonly<Record<string, readonly FloorMessageItem[]>>
  readonly activeBranchId?: string
}

export interface FloorBranchController {
  readonly locale: () => StoryLocale
  readonly branches: () => readonly StoryBranchSummary[]
  readonly snapshots: () => readonly ChapterSnapshotSummary[]
  readonly activeBranchId: () => string
  readonly activeBranch: () => StoryBranchSummary | undefined
  readonly floors: () => readonly RenderedFloorItem[]
  readonly selectedFloorIndex: () => number
  readonly selectedFloor: () => RenderedFloorItem | undefined
  readonly selectedRange: () => { readonly fromFloor: number; readonly toFloor: number } | null
  readonly pendingRollbackFloor: () => number | null
  readonly pendingConversion: () => FloorConversionActionKind | null
  readonly resolvedDistillModel: () => string | null
  readonly resolvedPolishModel: () => string | null
  readonly mergeStrategy: () => VariableMergeStrategy
  readonly lastConversionRequest: () => FloorConversionRequest | null
  readonly busyAction: () => string | null
  readonly actionError: () => string | null
  readonly setLocale: (locale: StoryLocale) => void
  readonly setBranches: (next: readonly StoryBranchSummary[]) => void
  readonly setSnapshots: (next: readonly ChapterSnapshotSummary[]) => void
  readonly setBranchFloors: (branchId: string, nextFloors: readonly FloorMessageItem[]) => void
  readonly setActiveBranchId: (branchId: string) => void
  readonly hydrate: (input: FloorBranchHydrationInput) => void
  readonly setActionState: (state: { readonly busy?: string | null; readonly error?: string | null }) => void
  readonly setResolvedModels: (models: {
    readonly distillModel?: string | null
    readonly polishModel?: string | null
  }) => void
  readonly selectBranch: (branchId: string) => boolean
  readonly cycleBranch: (delta?: 1 | -1) => StoryBranchSummary | undefined
  readonly forkFromSnapshot: (snapshotId: string, branchName?: string) => StoryBranchSummary | undefined
  readonly moveFloorSelection: (delta: number) => void
  readonly selectFloorAt: (listIndex: number) => void
  readonly prevSwipe: (nodeId?: string, opts?: { wrap?: boolean }) => number | undefined
  readonly nextSwipe: (nodeId?: string, opts?: { wrap?: boolean }) => number | undefined
  readonly setSwipe: (nodeId: string, swipeIndex: number) => number | undefined
  readonly selectFloorRange: (fromFloor: number, toFloor: number) => void
  readonly clearFloorRange: () => void
  readonly requestRollback: (targetFloorIndex?: number) => number | null
  readonly cancelRollback: () => void
  readonly confirmRollback: () => { readonly branchId: string; readonly targetFloorIndex: number; readonly removedCount: number } | null
  readonly setMergeStrategy: (strategy: VariableMergeStrategy) => void
  readonly requestConversion: (kind: FloorConversionActionKind) => FloorConversionActionKind | null
  readonly cancelConversion: () => void
  readonly confirmConversion: (opts?: { readonly useLlm?: boolean }) => FloorConversionRequest | null
  readonly triggerConversion: (
    kind: FloorConversionActionKind,
    opts?: { readonly useLlm?: boolean },
  ) => FloorConversionRequest | null
}

export function createFloorBranchController(options?: FloorBranchControllerOptions): FloorBranchController {
  const initBranches = options?.initialBranches ?? []
  const defaultBranchId = options?.initialBranchId ?? initBranches[0]?.id ?? "main"

  const [locale, setLocale] = createSignal<StoryLocale>(options?.initialLocale ?? "en")
  const [branches, setBranches] = createSignal<readonly StoryBranchSummary[]>(initBranches)
  const [snapshots, setSnapshots] = createSignal<readonly ChapterSnapshotSummary[]>(options?.initialSnapshots ?? [])
  const [floorsByBranch, setFloorsByBranch] = createSignal<Readonly<Record<string, readonly FloorMessageItem[]>>>(
    options?.initialFloorsByBranch ?? {},
  )
  const [activeBranchId, setActiveBranchId] = createSignal<string>(defaultBranchId)
  const [selectedFloorIndex, setSelectedFloorIndex] = createSignal<number>(0)
  const [selectedRange, setSelectedRange] = createSignal<{ readonly fromFloor: number; readonly toFloor: number } | null>(null)
  const [pendingRollbackFloor, setPendingRollbackFloor] = createSignal<number | null>(null)
  const [pendingConversion, setPendingConversion] = createSignal<FloorConversionActionKind | null>(null)
  const [resolvedDistillModel, setResolvedDistillModel] = createSignal<string | null>(
    options?.initialResolvedDistillModel ?? null,
  )
  const [resolvedPolishModel, setResolvedPolishModel] = createSignal<string | null>(
    options?.initialResolvedPolishModel ?? null,
  )
  const [mergeStrategy, setMergeStrategy] = createSignal<VariableMergeStrategy>(options?.initialMergeStrategy ?? "deep_merge")
  const [lastConversionRequest, setLastConversionRequest] = createSignal<FloorConversionRequest | null>(null)
  const [busyAction, setBusyAction] = createSignal<string | null>(null)
  const [actionError, setActionError] = createSignal<string | null>(null)

  const activeBranch = createMemo(() => branches().find((b) => b.id === activeBranchId()) ?? branches()[0])

  const rawActiveFloors = createMemo(() => floorsByBranch()[activeBranchId()] ?? [])

  const floors = createMemo(() => {
    const range = selectedRange()
    const currentLocale = locale()
    return rawActiveFloors().map((item) => buildRenderedFloorItem(item, range, 160, currentLocale))
  })

  const selectedFloor = createMemo(() => {
    const list = floors()
    if (list.length === 0) return undefined
    const idx = Math.max(0, Math.min(selectedFloorIndex(), list.length - 1))
    return list[idx]
  })

  const setBranchFloors = (branchId: string, nextFloors: readonly FloorMessageItem[]) => {
    setFloorsByBranch((curr) => ({ ...curr, [branchId]: nextFloors }))
    setBranches((curr) =>
      curr.map((b) => (b.id === branchId ? { ...b, floorCount: nextFloors.length } : b)),
    )
  }

  const setActiveBranchIdSilent = (branchId: string) => {
    if (!branchId || branchId === activeBranchId()) return
    batch(() => {
      setActiveBranchId(branchId)
      setSelectedFloorIndex(0)
      setSelectedRange(null)
      setPendingRollbackFloor(null)
      setPendingConversion(null)
    })
  }

  const hydrate = (input: FloorBranchHydrationInput) => {
    batch(() => {
      if (input.branches !== undefined) {
        setBranches(input.branches)
      }
      if (input.snapshots !== undefined) {
        setSnapshots(input.snapshots)
      }
      if (input.floorsByBranch !== undefined) {
        setFloorsByBranch(input.floorsByBranch)
      }
      if (input.activeBranchId !== undefined && input.activeBranchId !== activeBranchId()) {
        setActiveBranchId(input.activeBranchId)
        setSelectedFloorIndex(0)
        setSelectedRange(null)
        setPendingRollbackFloor(null)
        setPendingConversion(null)
      } else if (input.branches !== undefined && input.branches.length > 0) {
        const currId = activeBranchId()
        if (!input.branches.some((b) => b.id === currId)) {
          setActiveBranchId(input.branches[0].id)
          setSelectedFloorIndex(0)
          setSelectedRange(null)
          setPendingRollbackFloor(null)
          setPendingConversion(null)
        }
      }
    })
  }

  const setActionState = (state: { readonly busy?: string | null; readonly error?: string | null }) => {
    batch(() => {
      if ("busy" in state) setBusyAction(state.busy ?? null)
      if ("error" in state) setActionError(state.error ?? null)
    })
  }

  const setResolvedModels = (models: { readonly distillModel?: string | null; readonly polishModel?: string | null }) => {
    batch(() => {
      if ("distillModel" in models) setResolvedDistillModel(models.distillModel ?? null)
      if ("polishModel" in models) setResolvedPolishModel(models.polishModel ?? null)
    })
  }

  const selectBranch = (branchId: string): boolean => {
    const target = branches().find((b) => b.id === branchId)
    if (!target) return false
    setActiveBranchId(branchId)
    setSelectedFloorIndex(0)
    setSelectedRange(null)
    setPendingRollbackFloor(null)
    setPendingConversion(null)
    options?.onSwitchBranch?.(target)
    return true
  }

  const cycleBranch = (delta: 1 | -1 = 1): StoryBranchSummary | undefined => {
    const list = branches()
    if (list.length <= 1) return list[0]
    const currIdx = Math.max(0, list.findIndex((b) => b.id === activeBranchId()))
    const next = list[(currIdx + delta + list.length) % list.length]
    selectBranch(next.id)
    return next
  }

  const forkFromSnapshot = (snapshotId: string, branchName?: string): StoryBranchSummary | undefined => {
    const snapshot = snapshots().find((s) => s.snapshotId === snapshotId)
    if (!snapshot) return undefined

    const existingCount = branches().filter((b) => !b.isMain).length
    const name = branchName?.trim() || `trial-ch${snapshot.chapterNumber}-${existingCount + 1}`
    const id = `branch_${snapshot.chapterNumber}_${existingCount + 1}`
    const newBranch: StoryBranchSummary = {
      id,
      name,
      isMain: false,
      parentSnapshotId: snapshot.snapshotId,
      forkedFromChapter: snapshot.chapterNumber,
      forkedFromLabel: tr(
        locale(),
        `Ch.${snapshot.chapterNumber} · ${snapshot.title}`,
        `第${snapshot.chapterNumber}章 · ${snapshot.title}`,
      ),
      floorCount: 0,
      variableDiffCount: 0,
      updatedAt: Date.now(),
    }

    setBranches((curr) => [...curr, newBranch])
    setFloorsByBranch((curr) => ({ ...curr, [id]: [] }))
    setActiveBranchId(id)
    setSelectedFloorIndex(0)
    setSelectedRange(null)
    setPendingRollbackFloor(null)
    setPendingConversion(null)
    options?.onForkBranch?.({ snapshot, newBranch })
    return newBranch
  }

  const moveFloorSelection = (delta: number) => {
    const count = floors().length
    if (count === 0) {
      setSelectedFloorIndex(0)
      return
    }
    setSelectedFloorIndex((curr) => Math.max(0, Math.min(count - 1, curr + delta)))
  }

  const selectFloorAt = (listIndex: number) => {
    const count = floors().length
    if (count === 0) return
    setSelectedFloorIndex(Math.max(0, Math.min(count - 1, listIndex)))
  }

  const updateSwipe = (nodeId: string, computeIndex: (item: FloorMessageItem) => number): number | undefined => {
    const branchId = activeBranchId()
    const currentList = floorsByBranch()[branchId] ?? []
    const targetIdx = currentList.findIndex((item) => item.nodeId === nodeId)
    if (targetIdx === -1) return undefined

    const item = currentList[targetIdx]
    const nextIndex = computeIndex(item)
    if (nextIndex === item.activeSwipeIndex) return nextIndex

    const updated = currentList.map((entry, idx) =>
      idx === targetIdx ? { ...entry, activeSwipeIndex: nextIndex } : entry,
    )
    setFloorsByBranch((curr) => ({ ...curr, [branchId]: updated }))
    options?.onSwitchSwipe?.({ branchId, nodeId, swipeIndex: nextIndex })
    return nextIndex
  }

  const setSwipe = (nodeId: string, swipeIndex: number): number | undefined =>
    updateSwipe(nodeId, (item) => clampSwipeIndex(swipeIndex, item.swipes.length, false))

  const prevSwipe = (nodeId?: string, opts?: { wrap?: boolean }): number | undefined => {
    const id = nodeId ?? selectedFloor()?.floor.nodeId
    if (!id) return undefined
    return updateSwipe(id, (item) => clampSwipeIndex(item.activeSwipeIndex - 1, item.swipes.length, opts?.wrap ?? false))
  }

  const nextSwipe = (nodeId?: string, opts?: { wrap?: boolean }): number | undefined => {
    const id = nodeId ?? selectedFloor()?.floor.nodeId
    if (!id) return undefined
    return updateSwipe(id, (item) => clampSwipeIndex(item.activeSwipeIndex + 1, item.swipes.length, opts?.wrap ?? false))
  }

  const selectFloorRange = (fromFloor: number, toFloor: number) => {
    const lo = Math.min(fromFloor, toFloor)
    const hi = Math.max(fromFloor, toFloor)
    setSelectedRange({ fromFloor: lo, toFloor: hi })
  }

  const clearFloorRange = () => {
    setSelectedRange(null)
  }

  const requestRollback = (targetFloorIndex?: number): number | null => {
    const floorIdx = targetFloorIndex ?? selectedFloor()?.floor.floorIndex
    if (floorIdx === undefined) return null
    batch(() => {
      setPendingConversion(null)
      setPendingRollbackFloor(floorIdx)
    })
    return floorIdx
  }

  const cancelRollback = () => {
    setPendingRollbackFloor(null)
  }

  const confirmRollback = () => {
    const targetFloorIndex = pendingRollbackFloor()
    if (targetFloorIndex === null) return null

    const branchId = activeBranchId()
    const list = floorsByBranch()[branchId] ?? []
    const kept = list.filter((item) => item.floorIndex <= targetFloorIndex)
    const removedCount = list.length - kept.length

    setBranchFloors(branchId, kept)
    setPendingRollbackFloor(null)
    setSelectedRange(null)
    setSelectedFloorIndex(Math.max(0, kept.length - 1))

    const payload = { branchId, targetFloorIndex, removedCount }
    options?.onRollback?.(payload)
    return payload
  }

  const triggerConversion = (
    kind: FloorConversionActionKind,
    opts?: { readonly useLlm?: boolean },
  ): FloorConversionRequest | null => {
    const branch = activeBranch()
    const list = rawActiveFloors()
    if (!branch) return null

    const range = selectedRange()
    const selectedItems =
      range !== null
        ? list.filter((item) => item.floorIndex >= range.fromFloor && item.floorIndex <= range.toFloor)
        : list

    if (kind !== "merge_variables" && selectedItems.length === 0) {
      return null
    }

    const fromFloor = selectedItems[0]?.floorIndex ?? 0
    const toFloor = selectedItems[selectedItems.length - 1]?.floorIndex ?? 0

    const request: FloorConversionRequest = {
      kind,
      branchId: branch.id,
      branchName: branch.name,
      fromFloor,
      toFloor,
      floorNodeIds: selectedItems.map((item) => item.nodeId),
      mergeStrategy: kind === "merge_variables" ? mergeStrategy() : undefined,
      ...(opts?.useLlm !== undefined ? { useLlm: opts.useLlm } : {}),
    }
    setLastConversionRequest(request)
    options?.onConversionAction?.(request)
    return request
  }

  const requestConversion = (kind: FloorConversionActionKind): FloorConversionActionKind | null => {
    if (kind === "merge_variables") {
      setPendingConversion(null)
      triggerConversion(kind)
      return null
    }
    const branch = activeBranch()
    const list = rawActiveFloors()
    if (!branch) return null
    const range = selectedRange()
    const selectedItems =
      range !== null
        ? list.filter((item) => item.floorIndex >= range.fromFloor && item.floorIndex <= range.toFloor)
        : list
    if (selectedItems.length === 0) return null
    batch(() => {
      setPendingRollbackFloor(null)
      setPendingConversion(kind)
    })
    return kind
  }

  const cancelConversion = () => {
    setPendingConversion(null)
  }

  const confirmConversion = (opts?: { readonly useLlm?: boolean }): FloorConversionRequest | null => {
    const kind = pendingConversion()
    if (!kind) return null
    setPendingConversion(null)
    return triggerConversion(kind, opts)
  }

  return {
    locale,
    branches,
    snapshots,
    activeBranchId,
    activeBranch,
    floors,
    selectedFloorIndex,
    selectedFloor,
    selectedRange,
    pendingRollbackFloor,
    pendingConversion,
    resolvedDistillModel,
    resolvedPolishModel,
    mergeStrategy,
    lastConversionRequest,
    busyAction,
    actionError,
    setLocale,
    setBranches,
    setSnapshots,
    setBranchFloors,
    setActiveBranchId: setActiveBranchIdSilent,
    hydrate,
    setActionState,
    setResolvedModels,
    selectBranch,
    cycleBranch,
    forkFromSnapshot,
    moveFloorSelection,
    selectFloorAt,
    prevSwipe,
    nextSwipe,
    setSwipe,
    selectFloorRange,
    clearFloorRange,
    requestRollback,
    cancelRollback,
    confirmRollback,
    setMergeStrategy,
    requestConversion,
    cancelConversion,
    confirmConversion,
    triggerConversion,
  }
}
