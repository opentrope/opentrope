import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { MAIN_BRANCH_ID, StoryStateStore } from "@opentrope/story-state"
import { forkStoryBranch, getStoryBranches, initStoryWorkspace } from "../src/opentrope/service.js"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("getStoryBranches — cross-branch DAG parent links and per-node variableDiffs", () => {
  test("returns empty dagNodes cleanly for an uninitialized workspace", async () => {
    const dir = makeTempDir("ot-dag-empty-")
    const res = await getStoryBranches({ dir })
    expect(res.activeBranchId).toBe(MAIN_BRANCH_ID)
    expect(res.floors).toEqual([])
    expect(res.chapterSnapshots).toEqual([])
    expect(res.dagNodes).toEqual([])
  })

  test("returns cross-branch tavern floor DAG nodes and write chapter snapshots with parent links and variableDiffs", async () => {
    const dir = makeTempDir("ot-dag-full-")
    await initStoryWorkspace({ dir, title: "青云问道", protagonistName: "林尘" })

    const store = new StoryStateStore({ projectRoot: dir, autoSyncFiles: true })
    let mainHeadId = ""
    let ch1SnapId = ""
    let ch2SnapId = ""
    let altCh2SnapId = ""
    let floor1Id = ""
    let floor2Id = ""

    try {
      // Write-mode chapters on main with add/replace/remove variable changes
      const ch1 = store.commitChapterSnapshot({
        branchId: MAIN_BRANCH_ID,
        chapterNumber: 1,
        title: "初入山门",
        content: "山雨欲来风满楼，林尘握紧长剑。",
        patches: [
          { op: "replace", path: "/position/chapter", value: 1 },
          { op: "add", path: "/flags", value: { swordDrawn: true, weather: "rain" } },
        ],
      })
      ch1SnapId = ch1.id

      const ch2 = store.commitChapterSnapshot({
        branchId: MAIN_BRANCH_ID,
        chapterNumber: 2,
        title: "长老问心",
        content: "大殿之上，青云长老目光如炬。",
        patches: [
          { op: "replace", path: "/position/chapter", value: 2 },
          { op: "replace", path: "/flags/weather", value: "clear" },
          { op: "remove", path: "/flags/swordDrawn" },
        ],
      })
      ch2SnapId = ch2.id
      mainHeadId = ch2.id

      // Fork a write-mode alternate chapter branch from ch1
      const altWrite = store.forkBranch(ch1SnapId, "alt-ch2", { mode: "write" })
      const altCh2 = store.commitChapterSnapshot({
        branchId: altWrite.id,
        chapterNumber: 2,
        title: "夜遁后山",
        content: "林尘悄然离去，避开正殿锋芒。",
        patches: [
          { op: "replace", path: "/position/chapter", value: 2 },
          { op: "add", path: "/flags/escaped", value: true },
        ],
      })
      altCh2SnapId = altCh2.id
    } finally {
      store.close()
    }

    // Fork a tavern-mode rehearsal branch from main ch2 using service API
    const forkedTavern = await forkStoryBranch({
      dir,
      fromSnapshotId: mainHeadId,
      branchName: "tavern-duel",
      mode: "tavern",
    })

    const tavernStore = new StoryStateStore({ projectRoot: dir, autoSyncFiles: true })
    try {
      const f1 = tavernStore.appendFloor(forkedTavern.branch.id, {
        role: "user",
        content: "我拔剑直指长老。",
        title: "林尘",
        patches: [{ op: "add", path: "/duel", value: { stance: "aggressive" } }],
      })
      floor1Id = f1.id

      const f2 = tavernStore.appendFloor(forkedTavern.branch.id, {
        role: "assistant",
        content: "长老拂袖而起，寒光乍现。",
        title: "青云长老",
        patches: [
          { op: "replace", path: "/duel/stance", value: "countered" },
          { op: "add", path: "/duel/hp", value: 80 },
        ],
      })
      tavernStore.addSwipe(f2.id, {
        content: "长老微微颔首，收起剑势。",
        activate: false,
      })
      floor2Id = f2.id
    } finally {
      tavernStore.close()
    }

    const state = await getStoryBranches({ dir, branch: forkedTavern.branch.id })
    expect(state.activeBranchId).toBe(forkedTavern.branch.id)
    expect(state.branches.length).toBe(3)

    // 1. Active tavern branch floors are enriched with parentNodeId, branchId, snapshotId, swipes, and variableDiffs
    expect(state.floors.length).toBe(2)
    const dtoFloor1 = state.floors.find((f) => f.nodeId === floor1Id)
    expect(dtoFloor1?.snapshotId).toBe(floor1Id)
    expect(dtoFloor1?.parentNodeId).toBe(ch2SnapId)
    expect(dtoFloor1?.branchId).toBe(forkedTavern.branch.id)
    expect(dtoFloor1?.variableDiffs).toContainEqual({
      path: "/duel",
      op: "add",
      after: { stance: "aggressive" },
    })

    const dtoFloor2 = state.floors.find((f) => f.nodeId === floor2Id)
    expect(dtoFloor2?.parentNodeId).toBe(floor1Id)
    expect(dtoFloor2?.swipes.length).toBe(2)
    expect(dtoFloor2?.activeSwipeIndex).toBe(0)
    expect(dtoFloor2?.variableDiffs).toEqual([
      { path: "/duel/hp", op: "add", after: 80 },
      { path: "/duel/stance", op: "replace", before: "aggressive", after: "countered" },
    ])

    // 2. Write-mode chapterSnapshots include BOTH main and forked write branch chapters with parentSnapshotId & variableDiffs
    const snapMainCh1 = state.chapterSnapshots.find((s) => s.snapshotId === ch1SnapId)
    const snapMainCh2 = state.chapterSnapshots.find((s) => s.snapshotId === ch2SnapId)
    const snapAltCh2 = state.chapterSnapshots.find((s) => s.snapshotId === altCh2SnapId)
    expect(snapMainCh1?.branchId).toBe(MAIN_BRANCH_ID)
    expect(snapMainCh1?.parentSnapshotId).toBeTruthy()
    expect(snapMainCh1?.variableDiffs).toContainEqual({
      path: "/position/chapter",
      op: "replace",
      before: 0,
      after: 1,
    })

    expect(snapMainCh2?.parentSnapshotId).toBe(ch1SnapId)
    expect(snapMainCh2?.variableDiffs).toEqual([
      { path: "/flags/swordDrawn", op: "remove", before: true },
      { path: "/flags/weather", op: "replace", before: "rain", after: "clear" },
      { path: "/position/chapter", op: "replace", before: 1, after: 2 },
    ])

    expect(snapAltCh2?.parentSnapshotId).toBe(ch1SnapId)
    expect(snapAltCh2?.branchId).not.toBe(MAIN_BRANCH_ID)
    expect(snapAltCh2?.title).toBe("夜遁后山")
    expect(snapAltCh2?.variableDiffs).toContainEqual({
      path: "/flags/escaped",
      op: "add",
      after: true,
    })

    // 3. Complete cross-branch dagNodes contains init + all chapters + all tavern floors with unbroken parent links
    const dagNodes = state.dagNodes ?? []
    const dagIds = new Set(dagNodes.map((n) => n.nodeId))
    expect(dagIds.has(ch1SnapId)).toBe(true)
    expect(dagIds.has(ch2SnapId)).toBe(true)
    expect(dagIds.has(altCh2SnapId)).toBe(true)
    expect(dagIds.has(floor1Id)).toBe(true)
    expect(dagIds.has(floor2Id)).toBe(true)
    for (const node of dagNodes) {
      if (node.parentNodeId !== null) {
        expect(dagIds.has(node.parentNodeId)).toBe(true)
      }
      expect(node.parentNodeId).toBe(node.parentSnapshotId)
    }
  })

  test("caps huge per-node variableDiffs gracefully while reporting totalVariableDiffCount", async () => {
    const dir = makeTempDir("ot-dag-cap-")
    await initStoryWorkspace({ dir, title: "大千世界" })

    const store = new StoryStateStore({ projectRoot: dir, autoSyncFiles: true })
    let bigSnapId = ""
    try {
      const patches = Array.from({ length: 65 }, (_, index) => ({
        op: "add" as const,
        path: `/bulk_${String(index).padStart(2, "0")}`,
        value: index,
      }))
      const snap = store.commitChapterSnapshot({
        branchId: MAIN_BRANCH_ID,
        chapterNumber: 1,
        title: "群星",
        content: "群星璀璨。",
        patches,
      })
      bigSnapId = snap.id
    } finally {
      store.close()
    }

    const res = await getStoryBranches({ dir })
    const chapter = res.chapterSnapshots.find((s) => s.snapshotId === bigSnapId)
    expect(chapter?.variableDiffs?.length).toBe(50)
    expect(chapter?.totalVariableDiffCount).toBe(65)
    expect(chapter?.variableDiffsTruncated).toBe(true)

    const dagNode = res.dagNodes?.find((n) => n.snapshotId === bigSnapId)
    expect(dagNode?.variableDiffs.length).toBe(50)
    expect(dagNode?.totalVariableDiffCount).toBe(65)
    expect(dagNode?.variableDiffsTruncated).toBe(true)
  })
})
