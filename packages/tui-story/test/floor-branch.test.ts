// OpenTrope — @opentrope/tui-story tests: Floor/Message Log & Branch Controller
import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import {
  createFloorBranchController,
  FLOOR_CONVERSION_ACTIONS,
  formatSwipeBadge,
} from "../src/floor-branch-model"
import type {
  ChapterSnapshotSummary,
  FloorConversionRequest,
  FloorMessageItem,
  StoryBranchSummary,
} from "../src/types"

describe("floor-branch-model: CoW branches, snapshots, swipe < 1/3 >, rollback & 1-click conversion", () => {
  const branches: StoryBranchSummary[] = [
    { id: "main", name: "main", isMain: true, floorCount: 2, variableDiffCount: 0 },
    {
      id: "trial-1",
      name: "trial-ch12-alt",
      isMain: false,
      parentSnapshotId: "snap_12",
      forkedFromChapter: 12,
      floorCount: 3,
      variableDiffCount: 4,
    },
  ]

  const snapshots: ChapterSnapshotSummary[] = [
    { snapshotId: "snap_11", chapterNumber: 11, title: "风起山门", branchId: "main", charCount: 3120 },
    { snapshotId: "snap_12", chapterNumber: 12, title: "暗流破局", branchId: "main", charCount: 3480 },
  ]

  const trialFloors: FloorMessageItem[] = [
    {
      nodeId: "n1",
      floorIndex: 1,
      role: "user",
      speaker: "林尘",
      swipes: ["我亮出玄铁令，冷声质问长老。"],
      activeSwipeIndex: 0,
    },
    {
      nodeId: "n2",
      floorIndex: 2,
      role: "assistant",
      speaker: "青云长老",
      swipes: [
        "长老面色骤变，拂袖后退一步。<style>.x{color:red}</style>\n===【状态面板】===\n警戒：高\n==================",
        "长老眯起双目，缓缓抬手压下大殿躁动。",
        "长老大笑三声，竟直接拍碎案几。",
      ],
      activeSwipeIndex: 0,
      variablePatchCount: 2,
    },
    {
      nodeId: "n3",
      floorIndex: 3,
      role: "assistant",
      speaker: "苏婉",
      swipes: ["苏婉暗中递来一枚解毒丹。"],
      activeSwipeIndex: 0,
      variablePatchCount: 1,
    },
  ]

  test("handles swipe navigation (< 1/3 >) and degrades HTML/status blocks in floor previews", () => {
    expect(formatSwipeBadge(0, 3)).toBe("< 1/3 >")
    expect(formatSwipeBadge(2, 3)).toBe("< 3/3 >")

    createRoot((dispose) => {
      try {
        const swipeEvents: Array<{ nodeId: string; swipeIndex: number }> = []
        const ctrl = createFloorBranchController({
          initialBranches: branches,
          initialSnapshots: snapshots,
          initialBranchId: "trial-1",
          initialFloorsByBranch: { "trial-1": trialFloors },
          onSwitchSwipe: (evt) => swipeEvents.push({ nodeId: evt.nodeId, swipeIndex: evt.swipeIndex }),
        })

        const second = ctrl.floors()[1]
        expect(second.swipeBadge).toBe("< 1/3 >")
        expect(second.canPrevSwipe).toBe(false)
        expect(second.canNextSwipe).toBe(true)
        expect(second.previewText).toContain("长老面色骤变，拂袖后退一步。")
        expect(second.previewText).not.toContain("<style")
        expect(second.foldedChips.some((c) => c.includes("状态面板"))).toBe(true)

        expect(ctrl.nextSwipe("n2")).toBe(1)
        expect(ctrl.floors()[1].swipeBadge).toBe("< 2/3 >")
        expect(ctrl.floors()[1].previewText).toContain("缓缓抬手压下大殿躁动")

        expect(ctrl.nextSwipe("n2")).toBe(2)
        expect(ctrl.floors()[1].swipeBadge).toBe("< 3/3 >")
        expect(ctrl.floors()[1].canNextSwipe).toBe(false)

        expect(ctrl.prevSwipe("n2")).toBe(1)
        expect(swipeEvents).toEqual([
          { nodeId: "n2", swipeIndex: 1 },
          { nodeId: "n2", swipeIndex: 2 },
          { nodeId: "n2", swipeIndex: 1 },
        ])
      } finally {
        dispose()
      }
    })
  })

  test("supports safe two-step rollback and CoW branching from chapter snapshots", () => {
    createRoot((dispose) => {
      try {
        const rollbacks: number[] = []
        const ctrl = createFloorBranchController({
          initialBranches: branches,
          initialSnapshots: snapshots,
          initialBranchId: "trial-1",
          initialFloorsByBranch: { "trial-1": trialFloors },
          onRollback: (evt) => rollbacks.push(evt.removedCount),
        })

        expect(ctrl.requestRollback(1)).toBe(1)
        expect(ctrl.pendingRollbackFloor()).toBe(1)
        ctrl.cancelRollback()
        expect(ctrl.pendingRollbackFloor()).toBeNull()
        expect(ctrl.floors()).toHaveLength(3)

        ctrl.requestRollback(1)
        const result = ctrl.confirmRollback()
        expect(result).toEqual({ branchId: "trial-1", targetFloorIndex: 1, removedCount: 2 })
        expect(ctrl.floors()).toHaveLength(1)
        expect(ctrl.activeBranch()?.floorCount).toBe(1)
        expect(rollbacks).toEqual([2])

        const forked = ctrl.forkFromSnapshot("snap_12", "trial-rehearsal-2")
        expect(forked).toBeDefined()
        expect(forked!.name).toBe("trial-rehearsal-2")
        expect(forked!.forkedFromChapter).toBe(12)
        expect(ctrl.activeBranchId()).toBe(forked!.id)
      } finally {
        dispose()
      }
    })
  })

  test("dispatches all three 1-click conversion actions with floor range & merge strategy", () => {
    expect(FLOOR_CONVERSION_ACTIONS.map((a) => a.label)).toEqual([
      "Distill Outline",
      "Polish Chapter",
      "Merge Variables",
    ])

    createRoot((dispose) => {
      try {
        const dispatched: FloorConversionRequest[] = []
        const ctrl = createFloorBranchController({
          initialBranches: branches,
          initialSnapshots: snapshots,
          initialBranchId: "trial-1",
          initialFloorsByBranch: { "trial-1": trialFloors },
          onConversionAction: (req) => dispatched.push(req),
        })

        ctrl.selectFloorRange(1, 2)
        expect(ctrl.floors()[0].inSelectedRange).toBe(true)
        expect(ctrl.floors()[1].inSelectedRange).toBe(true)
        expect(ctrl.floors()[2].inSelectedRange).toBe(false)

        const outlineReq = ctrl.triggerConversion("extract_outline")
        expect(outlineReq).toMatchObject({
          kind: "extract_outline",
          branchId: "trial-1",
          fromFloor: 1,
          toFloor: 2,
          floorNodeIds: ["n1", "n2"],
        })

        const polishReq = ctrl.triggerConversion("polish_chapter")
        expect(polishReq?.kind).toBe("polish_chapter")

        ctrl.setMergeStrategy("patch_only")
        const mergeReq = ctrl.triggerConversion("merge_variables")
        expect(mergeReq).toMatchObject({
          kind: "merge_variables",
          mergeStrategy: "patch_only",
        })

        expect(dispatched).toHaveLength(3)
      } finally {
        dispose()
      }
    })
  })

  test("hydrates server branch snapshots silently without firing callbacks and tracks async action state", () => {
    createRoot((dispose) => {
      try {
        let callbacksFired = 0
        const ctrl = createFloorBranchController({
          initialBranches: [branches[0]],
          onSwitchBranch: () => {
            callbacksFired += 1
          },
          onForkBranch: () => {
            callbacksFired += 1
          },
          onSwitchSwipe: () => {
            callbacksFired += 1
          },
          onRollback: () => {
            callbacksFired += 1
          },
          onConversionAction: () => {
            callbacksFired += 1
          },
        })

        ctrl.hydrate({
          branches,
          snapshots,
          floorsByBranch: { "trial-1": trialFloors },
          activeBranchId: "trial-1",
        })

        expect(callbacksFired).toBe(0)
        expect(ctrl.activeBranchId()).toBe("trial-1")
        expect(ctrl.branches()).toHaveLength(2)
        expect(ctrl.snapshots()).toHaveLength(2)
        expect(ctrl.floors()).toHaveLength(3)

        ctrl.setActiveBranchId("main")
        expect(ctrl.activeBranchId()).toBe("main")
        expect(callbacksFired).toBe(0)

        ctrl.setActionState({ busy: "正在提炼为细纲…", error: null })
        expect(ctrl.busyAction()).toBe("正在提炼为细纲…")
        expect(ctrl.actionError()).toBeNull()

        ctrl.setActionState({ busy: null, error: "服务不可达" })
        expect(ctrl.busyAction()).toBeNull()
        expect(ctrl.actionError()).toBe("服务不可达")
      } finally {
        dispose()
      }
    })
  })

  test("supports P1-5 model confirmation step before Distill and Polish with useLlm flag and branch cycling", () => {
    createRoot((dispose) => {
      try {
        const dispatched: FloorConversionRequest[] = []
        const ctrl = createFloorBranchController({
          initialBranches: branches,
          initialSnapshots: snapshots,
          initialBranchId: "trial-1",
          initialFloorsByBranch: { "trial-1": trialFloors },
          initialResolvedDistillModel: "openai/gpt-4.1-mini",
          initialResolvedPolishModel: "anthropic/claude-sonnet-4-5",
          onConversionAction: (req) => dispatched.push(req),
        })

        expect(ctrl.resolvedDistillModel()).toBe("openai/gpt-4.1-mini")
        expect(ctrl.resolvedPolishModel()).toBe("anthropic/claude-sonnet-4-5")

        // Requesting distill opens confirmation without dispatching immediately
        expect(ctrl.requestConversion("extract_outline")).toBe("extract_outline")
        expect(ctrl.pendingConversion()).toBe("extract_outline")
        expect(dispatched).toHaveLength(0)

        // Confirm with LLM
        const llmReq = ctrl.confirmConversion({ useLlm: true })
        expect(llmReq?.kind).toBe("extract_outline")
        expect(llmReq?.useLlm).toBe(true)
        expect(ctrl.pendingConversion()).toBeNull()
        expect(dispatched).toHaveLength(1)

        // Request polish, then confirm local deterministic rules
        expect(ctrl.requestConversion("polish_chapter")).toBe("polish_chapter")
        const localReq = ctrl.confirmConversion({ useLlm: false })
        expect(localReq?.kind).toBe("polish_chapter")
        expect(localReq?.useLlm).toBe(false)
        expect(dispatched).toHaveLength(2)

        // Request distill then cancel
        expect(ctrl.requestConversion("extract_outline")).toBe("extract_outline")
        ctrl.cancelConversion()
        expect(ctrl.pendingConversion()).toBeNull()
        expect(dispatched).toHaveLength(2)

        // Mutual exclusion with rollback confirmation
        ctrl.requestConversion("polish_chapter")
        ctrl.requestRollback(1)
        expect(ctrl.pendingConversion()).toBeNull()
        expect(ctrl.pendingRollbackFloor()).toBe(1)

        // Merge variables executes immediately without confirmation
        expect(ctrl.requestConversion("merge_variables")).toBeNull()
        expect(dispatched).toHaveLength(3)
        expect(dispatched[2].kind).toBe("merge_variables")

        // Update resolved models dynamically & cycle branch
        ctrl.setResolvedModels({ distillModel: null, polishModel: "deepseek/deepseek-chat" })
        expect(ctrl.resolvedDistillModel()).toBeNull()
        expect(ctrl.resolvedPolishModel()).toBe("deepseek/deepseek-chat")
        expect(ctrl.cycleBranch(1)?.id).toBe("main")
        expect(ctrl.activeBranchId()).toBe("main")
      } finally {
        dispose()
      }
    })
  })
})
