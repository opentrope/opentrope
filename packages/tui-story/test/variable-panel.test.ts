// OpenTrope — @opentrope/tui-story tests: Native Terminal Variable Panel view-model
import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import {
  buildDefaultNovelSummary,
  computeVariableDiffMap,
  createVariablePanelController,
  detectVariableSchemaFlavor,
  dotPathToJsonPointer,
  escapeJsonPointerSegment,
  flattenVariableTree,
  isEditableVariableLeaf,
  parseInlineVariableInput,
} from "../src/variable-panel-model"
import type { DefaultNovelState, JsonPatchOperation } from "../src/types"

describe("variable-panel-model: Default Web-Novel Schema & MVU stat_data trees", () => {
  const prevNovel: DefaultNovelState = {
    position: { volume: 1, chapter: 11, chapter_title: "风起山门", time: "子夜", location: "青云峰" },
    characters: {
      林尘: { status: "轻伤", cultivation: "筑基初期", assets: ["青霜剑"] },
      苏婉: { status: "警惕", location: "药王谷" },
    },
    foreshadowing: [
      { id: "fs1", title: "断剑残纹", status: "已埋", planted_at: "第3章" },
      { id: "fs2", title: "长老密信", status: "推进", planted_at: "第7章" },
    ],
    timeline_events: [{ chapter: 11, event: "夜探藏经阁" }],
    next_chapter_commitments: ["揭开密信火漆印记"],
  }

  const nextNovel: DefaultNovelState = {
    position: { volume: 1, chapter: 12, chapter_title: "暗流破局", time: "黎明", location: "青云大殿" },
    characters: {
      林尘: {
        status: "<style>.s{color:red}</style>痊愈<iframe title='内伤进度'></iframe>",
        cultivation: "筑基中期",
        assets: ["青霜剑", "玄铁令"],
      },
      苏婉: { status: "信任", location: "青云峰" },
    },
    foreshadowing: [
      { id: "fs1", title: "断剑残纹", status: "推进", planted_at: "第3章" },
      { id: "fs2", title: "长老密信", status: "回收", planted_at: "第7章" },
      { id: "fs3", title: "北境异动", status: "已埋", planted_at: "第12章" },
    ],
    timeline_events: [
      { chapter: 11, event: "夜探藏经阁" },
      { chapter: 12, event: "大殿对质" },
    ],
    next_chapter_commitments: ["赴约北境边关", "查明玄铁令来历"],
  }

  test("detects schema flavors and computes Default Web-Novel summary accurately", () => {
    expect(detectVariableSchemaFlavor(nextNovel)).toBe("default_novel")
    expect(detectVariableSchemaFlavor({ stat_data: { hp: 100 } })).toBe("mvu_stat_data")
    expect(detectVariableSchemaFlavor({ position: { chapter: 1 }, stat_data: { hp: 100 } })).toBe("hybrid")

    const summary = buildDefaultNovelSummary(nextNovel)
    expect(summary).not.toBeNull()
    expect(summary?.positionText).toContain("Vol.1 · Ch.12 · 暗流破局")
    expect(buildDefaultNovelSummary(nextNovel, "zh")?.positionText).toContain("第1卷 · 第12章 · 暗流破局")
    expect(summary?.characterCount).toBe(2)
    expect(summary?.foreshadowingCounts).toEqual({ total: 3, planted: 1, progressed: 1, resolved: 1 })
    expect(summary?.timelineCount).toBe(2)
    expect(summary?.commitmentCount).toBe(2)
  })

  test("highlights diffs (+/~/-), degrades HTML inside variable values, and filters by search/onlyChanged", () => {
    createRoot((dispose) => {
      try {
        const ctrl = createVariablePanelController({
          initialTree: nextNovel,
          previousTree: prevNovel,
        })
        ctrl.expandAll()

        expect(ctrl.diffCounts().added).toBeGreaterThan(0)
        expect(ctrl.diffCounts().modified).toBeGreaterThan(0)

        const linStatus = ctrl.nodes().find((n) => n.path === "characters.林尘.status")
        expect(linStatus).toBeDefined()
        expect(linStatus?.diffStatus).toBe("modified")
        expect(linStatus?.previousDisplayValue).toBe("轻伤")
        expect(linStatus?.displayValue).toBe("痊愈")
        expect(linStatus?.displayValue).not.toContain("<iframe")
        expect(linStatus?.degradedBlocksCount).toBe(2)

        ctrl.setSearchQuery("玄铁令")
        const searchPaths = ctrl.nodes().map((n) => n.path)
        expect(searchPaths).toContain("characters")
        expect(searchPaths).toContain("characters.林尘")
        expect(searchPaths).toContain("characters.林尘.assets[1]")

        ctrl.setSearchQuery("")
        ctrl.toggleOnlyChanged()
        expect(ctrl.onlyChanged()).toBe(true)
        const leafNodes = ctrl.nodes().filter((n) => !n.expandable)
        expect(leafNodes.every((n) => n.diffStatus !== "unchanged")).toBe(true)

        ctrl.toggleViewMode()
        expect(ctrl.viewMode()).toBe("table")
      } finally {
        dispose()
      }
    })
  })

  test("supports MVU stat_data trees and explicit RFC 6902 patches while hiding $meta", () => {
    const prevMvu = {
      stat_data: {
        $meta: { extensible: true },
        时间: "清晨",
        好感度: { 苏婉: 45 },
        临时状态: "中毒",
      },
    }
    const currMvu = {
      stat_data: {
        $meta: { extensible: true },
        时间: "黄昏",
        好感度: { 苏婉: 62 },
      },
    }
    const patches: JsonPatchOperation[] = [
      { op: "replace", path: "/stat_data/好感度/苏婉", value: 62 },
      { op: "remove", path: "/stat_data/临时状态" },
    ]

    const diffs = computeVariableDiffMap(prevMvu, currMvu, patches)
    expect(diffs.get("stat_data.好感度.苏婉")?.status).toBe("modified")
    expect(diffs.get("stat_data.临时状态")?.status).toBe("removed")

    const flattened = flattenVariableTree(currMvu, {
      previousTree: prevMvu,
      explicitPatches: patches,
      expandedPaths: new Set(["stat_data", "stat_data.好感度"]),
    })
    expect(flattened.nodes.some((n) => n.key === "$meta")).toBe(false)
    expect(flattened.nodes.find((n) => n.path === "stat_data.临时状态")?.diffStatus).toBe("removed")
    expect(flattened.diffCounts.removed).toBe(1)
  })

  test("computes RFC 6901 JSON Pointers, parses inline edit scalars, and dispatches manual patch & undo", () => {
    expect(escapeJsonPointerSegment("a/b~c")).toBe("a~1b~0c")
    expect(dotPathToJsonPointer("characters.林尘.assets[1]")).toBe("/characters/林尘/assets/1")
    expect(dotPathToJsonPointer("foreshadowing[0].status")).toBe("/foreshadowing/0/status")

    expect(parseInlineVariableInput("true", "string")).toBe(true)
    expect(parseInlineVariableInput("false", "boolean")).toBe(false)
    expect(parseInlineVariableInput("null", "string")).toBeNull()
    expect(parseInlineVariableInput("42", "number")).toBe(42)
    expect(parseInlineVariableInput("-3.5", "string")).toBe(-3.5)
    expect(parseInlineVariableInput("0012", "string")).toBe("0012")
    expect(parseInlineVariableInput("青云大殿", "string")).toBe("青云大殿")
    expect(parseInlineVariableInput("", "string")).toBe("")

    createRoot((dispose) => {
      try {
        const patches: Array<{ readonly patch: readonly JsonPatchOperation[]; readonly note?: string }> = []
        let undoCount = 0
        const ctrl = createVariablePanelController({
          initialTree: {
            position: { chapter: 12, active: true, note: null },
            "slash/key": { "tilde~val": "hello" },
            tags: ["alpha", "beta"],
          },
          onPatchVariables: (patch, summaryNote) => {
            patches.push({ patch, note: summaryNote })
          },
          onUndoVariables: () => {
            undoCount += 1
          },
        })
        ctrl.expandAll()

        const rootNode = ctrl.nodes().find((n) => n.path === "position")
        expect(isEditableVariableLeaf(rootNode)).toBe(false)

        const chapterNode = ctrl.nodes().find((n) => n.path === "position.chapter")!
        expect(chapterNode.jsonPointer).toBe("/position/chapter")
        expect(isEditableVariableLeaf(chapterNode)).toBe(true)

        const escapedNode = ctrl.nodes().find((n) => n.jsonPointer === "/slash~1key/tilde~0val")
        expect(escapedNode).toBeDefined()

        const arrayLeaf = ctrl.nodes().find((n) => n.path === "tags[1]")!
        expect(arrayLeaf.jsonPointer).toBe("/tags/1")

        // Inline edit lifecycle: start -> draft -> commit
        expect(ctrl.startEditingNode(chapterNode)).toBe(true)
        expect(ctrl.editingPath()).toBe("position.chapter")
        expect(ctrl.editingDraft()).toBe("12")

        ctrl.setEditingDraft("18")
        const committed = ctrl.commitEditing()
        expect(committed?.value).toBe(18)
        expect(committed?.patch).toEqual([{ op: "replace", path: "/position/chapter", value: 18 }])
        expect(ctrl.editingPath()).toBeNull()
        expect(patches).toEqual([
          { patch: [{ op: "replace", path: "/position/chapter", value: 18 }], note: "Manual edit" },
        ])

        // Cancel editing does not dispatch
        expect(ctrl.startEditingNode(arrayLeaf)).toBe(true)
        ctrl.setEditingDraft("gamma")
        ctrl.cancelEditing()
        expect(ctrl.editingPath()).toBeNull()
        expect(patches).toHaveLength(1)

        // Undo dispatches handler cleanly
        expect(ctrl.undoVariables()).toBe(true)
        expect(undoCount).toBe(1)

        // setPatchHandlers rewires handlers dynamically (used by live-sync.ts)
        let rewiredUndo = 0
        ctrl.setPatchHandlers({
          onUndoVariables: () => {
            rewiredUndo += 1
          },
        })
        ctrl.undoVariables()
        expect(rewiredUndo).toBe(1)
      } finally {
        dispose()
      }
    })
  })
})
