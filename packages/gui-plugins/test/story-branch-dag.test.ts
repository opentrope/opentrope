import { describe, expect, test } from "bun:test"
import type { BranchesStateResponse, BranchDagNodeDto, VariableDiffEntryDto } from "@opencode/client/opentrope"
import {
  buildBranchDagLayout,
  buildCompactExcerpt,
  computeDagCanvasGeometry,
  computeDagRailGeometry,
  formatDagTimestamp,
  formatDiffValue,
  formatVariableDiffEntry,
  formatVariableDiffList,
  laneToneIndex,
} from "../src/story/branch-dag-layout"
import { STORY_MESSAGES_EN, STORY_MESSAGES_ZH, translateStory } from "../src/story/i18n"

function makeChapterNode(
  overrides: Partial<BranchDagNodeDto> & Pick<BranchDagNodeDto, "nodeId" | "branchId" | "chapterNumber">,
): BranchDagNodeDto {
  return {
    snapshotId: overrides.snapshotId ?? overrides.nodeId,
    parentNodeId: overrides.parentNodeId ?? null,
    parentSnapshotId: overrides.parentSnapshotId ?? overrides.parentNodeId ?? null,
    kind: "chapter",
    floorIndex: overrides.floorIndex ?? overrides.chapterNumber ?? 1,
    title: overrides.title ?? `第${overrides.chapterNumber}章`,
    charCount: overrides.charCount ?? 2400,
    variablePatchCount: overrides.variablePatchCount ?? overrides.variableDiffs?.length ?? 0,
    variableDiffs: overrides.variableDiffs ?? [],
    ...overrides,
  }
}

function makeFloorNode(
  overrides: Partial<BranchDagNodeDto> & Pick<BranchDagNodeDto, "nodeId" | "branchId" | "floorIndex">,
): BranchDagNodeDto {
  return {
    snapshotId: overrides.snapshotId ?? overrides.nodeId,
    parentNodeId: overrides.parentNodeId ?? null,
    parentSnapshotId: overrides.parentSnapshotId ?? overrides.parentNodeId ?? null,
    kind: "floor",
    role: overrides.role ?? "assistant",
    speaker: overrides.speaker ?? "艾莉亚",
    swipes: overrides.swipes ?? ["第一版台词"],
    activeSwipeIndex: overrides.activeSwipeIndex ?? 0,
    variablePatchCount: overrides.variablePatchCount ?? overrides.variableDiffs?.length ?? 0,
    variableDiffs: overrides.variableDiffs ?? [],
    ...overrides,
  }
}

describe("story branch DAG layout: lanes, rows, forks, nested forks, and merges", () => {
  test("lays out a single linear main branch on lane 0 with sequential rows and straight edges", () => {
    const response: BranchesStateResponse = {
      dir: "/book",
      activeBranchId: "main",
      branches: [
        {
          id: "main",
          name: "main",
          isMain: true,
          headSnapshotId: "ch3",
          floorCount: 3,
          variableDiffCount: 0,
          mode: "write",
          status: "active",
        },
      ],
      floors: [],
      chapterSnapshots: [],
      dagNodes: [
        {
          nodeId: "init",
          snapshotId: "init",
          parentNodeId: null,
          parentSnapshotId: null,
          branchId: "main",
          kind: "init",
          floorIndex: 0,
          variablePatchCount: 0,
          variableDiffs: [],
          timestamp: 1000,
        },
        makeChapterNode({ nodeId: "ch1", branchId: "main", parentNodeId: "init", chapterNumber: 1, timestamp: 2000 }),
        makeChapterNode({ nodeId: "ch2", branchId: "main", parentNodeId: "ch1", chapterNumber: 2, timestamp: 3000 }),
        makeChapterNode({ nodeId: "ch3", branchId: "main", parentNodeId: "ch2", chapterNumber: 3, timestamp: 4000 }),
      ],
      updatedAt: "2026-12-27T00:00:00.000Z",
    }

    const layout = buildBranchDagLayout(response, { viewMode: "write" })

    expect(layout.resolvedMode).toBe("write")
    expect(layout.usedFallback).toBe(false)
    expect(layout.laneCount).toBe(1)
    expect(layout.rowCount).toBe(3)
    expect(layout.nodes.map((n) => [n.nodeId, n.lane, n.row, n.isActiveHead])).toEqual([
      ["ch1", 0, 0, false],
      ["ch2", 0, 1, false],
      ["ch3", 0, 2, true],
    ])
    expect(layout.edges).toEqual([
      {
        id: "ch1->ch2:straight",
        fromNodeId: "ch1",
        toNodeId: "ch2",
        fromLane: 0,
        toLane: 0,
        fromRow: 0,
        toRow: 1,
        fromOrder: 0,
        toOrder: 1,
        kind: "straight",
        branchId: "main",
      },
      {
        id: "ch2->ch3:straight",
        fromNodeId: "ch2",
        toNodeId: "ch3",
        fromLane: 0,
        toLane: 0,
        fromRow: 1,
        toRow: 2,
        fromOrder: 1,
        toOrder: 2,
        kind: "straight",
        branchId: "main",
      },
    ])
  })

  test("places multi-branch forks, nested forks, and merge edges with strict top-to-bottom rows", () => {
    const response: BranchesStateResponse = {
      dir: "/book",
      activeBranchId: "nested",
      branches: [
        {
          id: "main",
          name: "main",
          isMain: true,
          headSnapshotId: "merge1",
          floorCount: 3,
          variableDiffCount: 0,
          mode: "write",
          status: "active",
        },
        {
          id: "route-a",
          name: "route-a",
          isMain: false,
          headSnapshotId: "a2",
          parentSnapshotId: "ch1",
          floorCount: 2,
          variableDiffCount: 3,
          mode: "write",
          status: "merged",
        },
        {
          id: "nested",
          name: "nested-what-if",
          isMain: false,
          headSnapshotId: "n1",
          parentSnapshotId: "a1",
          floorCount: 1,
          variableDiffCount: 2,
          mode: "write",
          status: "active",
        },
      ],
      floors: [],
      chapterSnapshots: [],
      dagNodes: [
        makeChapterNode({ nodeId: "ch1", branchId: "main", parentNodeId: null, chapterNumber: 1, timestamp: 100 }),
        makeChapterNode({ nodeId: "ch2", branchId: "main", parentNodeId: "ch1", chapterNumber: 2, timestamp: 200 }),
        makeChapterNode({ nodeId: "a1", branchId: "route-a", parentNodeId: "ch1", chapterNumber: 2, timestamp: 210 }),
        makeChapterNode({ nodeId: "a2", branchId: "route-a", parentNodeId: "a1", chapterNumber: 3, timestamp: 300 }),
        makeChapterNode({ nodeId: "n1", branchId: "nested", parentNodeId: "a1", chapterNumber: 3, timestamp: 310 }),
        {
          nodeId: "merge1",
          snapshotId: "merge1",
          parentNodeId: "ch2",
          parentSnapshotId: "ch2",
          branchId: "main",
          kind: "merge",
          floorIndex: 3,
          title: "Merge route-a -> main",
          swipes: ['Merged variables from branch "route-a" (three-way)'],
          activeSwipeIndex: 0,
          timestamp: 400,
          variablePatchCount: 2,
          variableDiffs: [{ path: "/affinity/aria", op: "replace", before: 10, after: 25 }],
        },
      ],
      updatedAt: "2026-12-27T00:00:00.000Z",
    }

    const layout = buildBranchDagLayout(response, { viewMode: "write" })
    const byId = new Map(layout.nodes.map((node) => [node.nodeId, node]))

    expect(layout.lanes.map((lane) => [lane.branchId, lane.lane])).toEqual([
      ["main", 0],
      ["route-a", 1],
      ["nested", 2],
    ])

    // Fork points and active head
    expect(byId.get("ch1")?.isForkOrigin).toBe(true)
    expect(byId.get("a1")?.isForkOrigin).toBe(true)
    expect(byId.get("n1")?.isActiveHead).toBe(true)
    expect(byId.get("merge1")?.isMergeTarget).toBe(true)

    // Strict top-to-bottom invariant across all edges
    for (const edge of layout.edges) {
      expect(edge.fromRow).toBeLessThan(edge.toRow)
      expect(edge.fromOrder).toBeLessThan(edge.toOrder)
    }

    // Merge node sits below both main parent (ch2) and merged branch head (a2)
    const ch2Row = byId.get("ch2")?.row ?? -1
    const a2Row = byId.get("a2")?.row ?? -1
    const mergeRow = byId.get("merge1")?.row ?? -1

    expect(mergeRow).toBeGreaterThan(ch2Row)
    expect(mergeRow).toBeGreaterThan(a2Row)

    // Explicit edge types: straight, two forks (0->1 and 1->2), and merge (1->0)
    expect(layout.edges.find((e) => e.fromNodeId === "ch1" && e.toNodeId === "a1")?.kind).toBe("fork")
    expect(layout.edges.find((e) => e.fromNodeId === "a1" && e.toNodeId === "n1")?.kind).toBe("fork")
    expect(layout.edges.find((e) => e.fromNodeId === "ch2" && e.toNodeId === "merge1")?.kind).toBe("straight")
    expect(layout.edges.find((e) => e.fromNodeId === "a2" && e.toNodeId === "merge1")).toMatchObject({
      fromLane: 1,
      toLane: 0,
      kind: "merge",
      branchId: "route-a",
    })

    // Active branch filter keeps nested branch + its inherited lineage (ch1 -> a1 -> n1) and excludes ch2/a2/merge1
    const activeOnly = buildBranchDagLayout(response, { viewMode: "write", branchFilter: "active" })

    expect(activeOnly.nodes.map((node) => node.nodeId)).toEqual(["ch1", "a1", "n1"])
    expect(activeOnly.nodes.map((node) => node.isInheritedAncestor)).toEqual([true, true, false])
  })

  test("preserves init anchor node when branches fork directly from init", () => {
    const response: BranchesStateResponse = {
      dir: "/book",
      activeBranchId: "main",
      branches: [
        { id: "main", name: "main", isMain: true, headSnapshotId: "ch1", floorCount: 1, variableDiffCount: 0, mode: "write", status: "active" },
        { id: "alt", name: "alt", isMain: false, headSnapshotId: "alt1", parentSnapshotId: "init", floorCount: 1, variableDiffCount: 1, mode: "write", status: "active" },
      ],
      floors: [],
      chapterSnapshots: [],
      dagNodes: [
        {
          nodeId: "init",
          snapshotId: "init",
          parentNodeId: null,
          parentSnapshotId: null,
          branchId: "main",
          kind: "init",
          floorIndex: 0,
          variablePatchCount: 0,
          variableDiffs: [],
          timestamp: 100,
        },
        makeChapterNode({ nodeId: "ch1", branchId: "main", parentNodeId: "init", chapterNumber: 1, timestamp: 200 }),
        makeChapterNode({ nodeId: "alt1", branchId: "alt", parentNodeId: "init", chapterNumber: 1, timestamp: 210 }),
      ],
      updatedAt: "2026-12-27T00:00:00.000Z",
    }

    const layout = buildBranchDagLayout(response, { viewMode: "write" })

    expect(layout.nodes.map((node) => [node.nodeId, node.kind, node.lane, node.row])).toEqual([
      ["init", "init", 0, 0],
      ["ch1", "chapter", 0, 1],
      ["alt1", "chapter", 1, 1],
    ])
    expect(layout.edges.find((e) => e.fromNodeId === "init" && e.toNodeId === "alt1")?.kind).toBe("fork")
  })
})

describe("story branch DAG layout: write vs tavern filtering and fallback generation", () => {
  test("filters chapter snapshots in write mode vs floors + swipes in tavern mode and auto-resolves mode", () => {
    const mixed: BranchesStateResponse = {
      dir: "/book",
      activeBranchId: "main",
      branches: [
        { id: "main", name: "main", isMain: true, headSnapshotId: "f2", floorCount: 2, variableDiffCount: 0, mode: "tavern", status: "active" },
      ],
      floors: [],
      chapterSnapshots: [],
      dagNodes: [
        {
          nodeId: "init",
          snapshotId: "init",
          parentNodeId: null,
          parentSnapshotId: null,
          branchId: "main",
          kind: "init",
          floorIndex: 0,
          variablePatchCount: 0,
          variableDiffs: [],
          timestamp: 10,
        },
        makeChapterNode({
          nodeId: "ch1",
          branchId: "main",
          parentNodeId: "init",
          chapterNumber: 1,
          title: "初入高塔",
          charCount: 3120,
          timestamp: 20,
        }),
        {
          nodeId: "cp1",
          snapshotId: "cp1",
          parentNodeId: "ch1",
          parentSnapshotId: "ch1",
          branchId: "main",
          kind: "checkpoint",
          floorIndex: 2,
          variablePatchCount: 0,
          variableDiffs: [],
          timestamp: 25,
        },
        makeFloorNode({
          nodeId: "f1",
          branchId: "main",
          parentNodeId: "cp1",
          floorIndex: 1,
          role: "user",
          speaker: "林越",
          swipes: ["推开玻璃高塔的石门。"],
          activeSwipeIndex: 0,
          timestamp: 30,
        }),
        makeFloorNode({
          nodeId: "f2",
          branchId: "main",
          parentNodeId: "f1",
          floorIndex: 2,
          role: "assistant",
          speaker: "艾莉亚",
          swipes: ["候选一：欢迎回来。", "候选二：你终于来了。", "候选三：站住！"],
          activeSwipeIndex: 1,
          variablePatchCount: 1,
          variableDiffs: [{ path: "/location", op: "replace", before: "门外", after: "大厅" }],
          timestamp: 40,
        }),
      ],
      updatedAt: "2026-12-27T00:00:00.000Z",
    }

    const writeView = buildBranchDagLayout(mixed, { viewMode: "auto", activeStoryMode: "write" })

    expect(writeView.resolvedMode).toBe("write")
    expect(writeView.hasWriteNodes).toBe(true)
    expect(writeView.hasTavernNodes).toBe(true)
    expect(writeView.nodes.map((node) => node.nodeId)).toEqual(["ch1"])
    expect(writeView.nodes[0]?.chapterNumber).toBe(1)
    expect(writeView.nodes[0]?.charCount).toBe(3120)

    const tavernView = buildBranchDagLayout(mixed, { viewMode: "auto", activeStoryMode: "tavern" })

    expect(tavernView.resolvedMode).toBe("tavern")
    expect(tavernView.nodes.map((node) => node.nodeId)).toEqual(["f1", "f2"])
    expect(tavernView.nodes[1]?.swipes.length).toBe(3)
    expect(tavernView.nodes[1]?.activeSwipeIndex).toBe(1)
    expect(tavernView.nodes[1]?.excerpt).toBe("候选二：你终于来了。")
    expect(tavernView.nodes[1]?.totalVariableDiffCount).toBe(1)
    expect(tavernView.edges).toHaveLength(1)
    expect(tavernView.edges[0]?.fromNodeId).toBe("f1")
    expect(tavernView.edges[0]?.toNodeId).toBe("f2")
  })

  test("synthesizes fallback graph from chapterSnapshots and floors when dagNodes is absent or empty", () => {
    const fallbackResponse: BranchesStateResponse = {
      dir: "/book",
      activeBranchId: "alt",
      branches: [
        { id: "main", name: "main", isMain: true, headSnapshotId: "s1", floorCount: 1, variableDiffCount: 0, mode: "write", status: "active" },
        { id: "alt", name: "alt-route", isMain: false, headSnapshotId: "s2", parentSnapshotId: "s1", floorCount: 1, variableDiffCount: 1, mode: "write", status: "active" },
      ],
      chapterSnapshots: [
        {
          snapshotId: "s1",
          chapterNumber: 1,
          title: "第一章 启程",
          branchId: "main",
          charCount: 2800,
          parentSnapshotId: null,
          variableDiffs: [{ path: "/hero/hp", op: "add", after: 100 }],
        },
        {
          snapshotId: "s2",
          chapterNumber: 2,
          title: "第二章 岔路",
          branchId: "alt",
          charCount: 3100,
          parentSnapshotId: "s1",
          variableDiffs: [{ path: "/hero/hp", op: "replace", before: 100, after: 80 }],
        },
      ],
      floors: [
        {
          nodeId: "fl-1",
          floorIndex: 1,
          role: "user",
          speaker: "林越",
          swipes: ["试戏开场"],
          activeSwipeIndex: 0,
          branchId: "alt",
        },
      ],
      dagNodes: [],
      updatedAt: "2026-12-27T00:00:00.000Z",
    }

    const writeFallback = buildBranchDagLayout(fallbackResponse, { viewMode: "write" })

    expect(writeFallback.usedFallback).toBe(true)
    expect(writeFallback.nodes.map((n) => [n.nodeId, n.lane, n.row])).toEqual([
      ["s1", 0, 0],
      ["s2", 1, 1],
    ])
    expect(writeFallback.edges[0]?.kind).toBe("fork")

    const tavernFallback = buildBranchDagLayout(fallbackResponse, { viewMode: "tavern" })

    expect(tavernFallback.usedFallback).toBe(true)
    expect(tavernFallback.nodes.map((n) => n.nodeId)).toEqual(["fl-1"])

    const empty = buildBranchDagLayout(undefined, { activeStoryMode: "tavern" })

    expect(empty.resolvedMode).toBe("tavern")
    expect(empty.nodes).toEqual([])
    expect(empty.edges).toEqual([])
  })

  test("computes non-overlapping 2D canvas and compact rail SVG geometry", () => {
    const response: BranchesStateResponse = {
      dir: "/book",
      activeBranchId: "main",
      branches: [
        { id: "main", name: "main", isMain: true, headSnapshotId: "ch2", floorCount: 2, variableDiffCount: 0, mode: "write", status: "active" },
        { id: "side", name: "side", isMain: false, headSnapshotId: "s2", parentSnapshotId: "ch1", floorCount: 1, variableDiffCount: 1, mode: "write", status: "active" },
      ],
      floors: [],
      chapterSnapshots: [],
      dagNodes: [
        makeChapterNode({ nodeId: "ch1", branchId: "main", parentNodeId: null, chapterNumber: 1, timestamp: 100 }),
        makeChapterNode({ nodeId: "ch2", branchId: "main", parentNodeId: "ch1", chapterNumber: 2, timestamp: 200 }),
        makeChapterNode({ nodeId: "s2", branchId: "side", parentNodeId: "ch1", chapterNumber: 2, timestamp: 210 }),
      ],
      updatedAt: "2026-12-27T00:00:00.000Z",
    }

    const layout = buildBranchDagLayout(response, { viewMode: "write" })
    const canvas = computeDagCanvasGeometry(layout)

    expect(canvas.width).toBeGreaterThan(400)
    expect(canvas.height).toBeGreaterThan(200)
    expect(canvas.nodeRects["ch2"]?.x).toBeLessThan(canvas.nodeRects["s2"]?.x ?? 0)
    expect(canvas.edgePaths.find((e) => e.kind === "straight")?.path).toStartWith("M ")
    expect(canvas.edgePaths.find((e) => e.kind === "fork")?.path).toContain(" C ")

    const rail = computeDagRailGeometry(layout)

    expect(rail.railWidth).toBeGreaterThanOrEqual(32)
    expect(rail.nodeCenters["ch1"]?.x).toBeLessThan(rail.nodeCenters["s2"]?.x ?? 0)
    expect(rail.edgePaths.find((e) => e.kind === "fork")?.path).toContain(" C ")
    expect(laneToneIndex(0)).toBe(0)
    expect(laneToneIndex(5)).toBe(0)
  })
})

describe("story branch DAG variable diff formatting and i18n helpers", () => {
  test("formats add, replace, and remove variable diffs with truncation summary", () => {
    const diffs: readonly VariableDiffEntryDto[] = [
      { path: "/inventory/sword", op: "add", after: { name: "星辰剑", rank: "S" } },
      { path: "/hero/hp", op: "replace", before: 100, after: 75 },
      { path: "/buffs/shield", op: "remove", before: true },
    ]

    expect(formatVariableDiffEntry(diffs[0]!).summary).toBe('+ /inventory/sword: {"name":"星辰剑","rank":"S"}')
    expect(formatVariableDiffEntry(diffs[1]!).summary).toBe("~ /hero/hp: 100 → 75")
    expect(formatVariableDiffEntry(diffs[2]!).summary).toBe("- /buffs/shield: true")

    const list = formatVariableDiffList(diffs, { truncated: true, totalCount: 8 })

    expect(list.shownCount).toBe(3)
    expect(list.totalCount).toBe(8)
    expect(list.omittedCount).toBe(5)
    expect(list.truncated).toBe(true)

    expect(formatDiffValue("")).toBe('""')
    expect(formatDiffValue(null)).toBe("null")
    expect(formatDiffValue(undefined)).toBe("undefined")
    expect(formatDiffValue("a".repeat(80), 10)).toBe("aaaaaaaaa…")
    expect(buildCompactExcerpt("  第一行\n\n第二行  ", 20)).toBe("第一行 第二行")
    expect(formatDagTimestamp(Date.UTC(2026, 4, 9, 8, 4, 0))).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    expect(formatDagTimestamp(undefined)).toBe("")
  })

  test("provides EN/ZH branchDag.* keys with working parameter interpolation", () => {
    const dagKeys = Object.keys(STORY_MESSAGES_EN).filter((key) => key.startsWith("branchDag."))
    const zhMap = new Map<string, string>(Object.entries(STORY_MESSAGES_ZH))

    expect(dagKeys.length).toBeGreaterThan(30)

    for (const key of dagKeys) {
      expect(zhMap.get(key)).toBeTruthy()
    }

    expect(translateStory("en", "branchDag.summaryCounts", { branches: 3, nodes: 12 })).toBe("3 branches · 12 nodes")
    expect(translateStory("zh", "branchDag.summaryCounts", { branches: 3, nodes: 12 })).toBe("3 条分支 · 12 个节点")
    expect(translateStory("zh", "branchDag.chapterLabel", { num: 7 })).toBe("第7章")
    expect(translateStory("en", "branchDag.floorLabel", { num: 4 })).toBe("F4")
  })
})
