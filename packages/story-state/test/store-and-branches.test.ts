import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  MAIN_BRANCH_ID,
  StoryStateStore,
  SummaryEngine,
  createDefaultNovelSchema,
  createForeshadowingItem,
  createTimelineEvent,
  getVariableByPath,
  type VariableTree,
} from "../src/index.ts"

const tempDirs: string[] = []

function makeProjectDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "opentrope-story-state-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("StoryStateStore SQLite + Atomic Filesystem Sync", () => {
  test("persists SQLite state and atomically syncs variables.current.json, summaries.md, and 上下文.md", () => {
    const projectRoot = makeProjectDir()
    const initial = createDefaultNovelSchema({
      position: { volume: 1, chapter: 1, story_time: "初春", scene: "白鹭渡口" },
      characters: {
        周明远: {
          identity: "渡口掌柜",
          location: "白鹭渡口",
          goal: "查清沉船旧案",
          state: "警惕",
          resources: ["账本", "银锭"],
          relationships: { 许青禾: "旧识" },
          knowledge: ["官船失事非天灾"],
        },
      },
      foreshadowing: [
        createForeshadowingItem({
          id: "FS-101",
          summary: "水下铁匣刻有盐司徽记",
          status: "已埋",
          planted_chapter: 1,
          planned_chapter: 8,
        }),
      ],
      timeline_events: [
        createTimelineEvent({
          id: "EV-101",
          objective_fact: "盐司判官连夜调换了押运名单",
          reader_knowledge: "只发现名单页码缺失",
          reveal_status: "未揭示",
        }),
      ],
      long_term_constraints: ["保持低魔写实基调"],
      next_chapter_commitments: ["周明远夜探盐仓查对封条"],
    })

    const store = new StoryStateStore({
      projectRoot,
      initialVariables: initial as unknown as VariableTree,
    })

    const ch1 = store.commitChapterSnapshot({
      chapterNumber: 1,
      volumeNumber: 1,
      title: "夜渡白鹭",
      content: "第一回正文内容。",
      patches: [
        { op: "replace", path: "/position/scene", value: "盐仓外墙" },
        { op: "add", path: "/characters/周明远/resources/-", value: "铁钩" },
      ],
    })

    expect(ch1.kind).toBe("chapter")
    expect(ch1.chapterNumber).toBe(1)

    const trackingDir = join(projectRoot, "追踪")
    expect(existsSync(join(trackingDir, "state.db"))).toBe(true)
    expect(existsSync(join(trackingDir, "variables.current.json"))).toBe(true)
    expect(existsSync(join(trackingDir, "summaries.md"))).toBe(true)
    expect(existsSync(join(trackingDir, "上下文.md"))).toBe(true)

    // No dangling temp files after atomic write
    const files = readdirSync(trackingDir)
    expect(files.some((f) => f.includes(".tmp."))).toBe(false)

    const syncedJson = JSON.parse(
      readFileSync(join(trackingDir, "variables.current.json"), "utf8"),
    ) as VariableTree
    expect(getVariableByPath(syncedJson, "position.scene")).toBe("盐仓外墙")
    expect(getVariableByPath(syncedJson, "characters.周明远.resources[2]")).toBe("铁钩")

    const contextMd = readFileSync(join(trackingDir, "上下文.md"), "utf8")
    expect(contextMd).toContain("盐仓外墙")
    expect(contextMd).toContain("FS-101")
    expect(contextMd).toContain("周明远夜探盐仓查对封条")

    // Record chapter + volume summaries and confirm summaries.md auto-syncs
    const summaryEngine = new SummaryEngine(store)
    summaryEngine.recordChapterSummary({
      volumeNumber: 1,
      chapterNumber: 1,
      title: "夜渡白鹭",
      content: "周明远在白鹭渡口发现盐司沉船线索，潜至盐仓外墙。",
      keyFacts: ["发现水下铁匣"],
    })
    summaryEngine.rollupVolumeDeterministically(MAIN_BRANCH_ID, 1, { title: "白鹭暗流" })

    const summariesMd = readFileSync(join(trackingDir, "summaries.md"), "utf8")
    expect(summariesMd).toContain("白鹭暗流")
    expect(summariesMd).toContain("夜渡白鹭")
    expect(summariesMd).toContain("发现水下铁匣")

    store.close()

    // Re-open SQLite DB from disk and verify full durability
    const reopened = new StoryStateStore({ projectRoot })
    const head = reopened.getBranchHead(MAIN_BRANCH_ID)
    expect(head.id).toBe(ch1.id)
    expect(getVariableByPath(head.variables, "position.scene")).toBe("盐仓外墙")
    reopened.close()
  })

  test("rolls back SQLite transaction cleanly when an exception occurs", () => {
    const store = new StoryStateStore({ inMemory: true })
    const beforeHead = store.getBranchHead(MAIN_BRANCH_ID)

    expect(() => {
      store.runInTransaction(() => {
        store.setCustomOverride("ns.key", "temporary")
        throw new Error("Simulated crash")
      })
    }).toThrow("Simulated crash")

    expect(store.getCustomOverrides()).toEqual({})
    expect(store.getBranchHead(MAIN_BRANCH_ID).id).toBe(beforeHead.id)
    store.close()
  })
})

describe("Copy-on-Write Snapshot DAG, Swipes, Rollback & 3-Way Merge", () => {
  test("forks CoW branches with zero blob duplication and strict isolation from main", () => {
    const projectRoot = makeProjectDir()
    const store = new StoryStateStore({
      projectRoot,
      initialVariables: {
        position: { volume: 1, chapter: 1, story_time: "子时", scene: "客栈" },
        gold: 100,
        flags: { allied: false },
      },
    })

    const ch1 = store.commitChapterSnapshot({
      chapterNumber: 1,
      title: "初入长安",
      content: "主线第一章正文。",
      patches: [{ op: "replace", path: "/gold", value: 150 }],
    })
    const blobsBeforeFork = store.countVariableBlobs()

    const branch = store.forkBranch(ch1.id, "rehearsal-tavern-1")
    expect(branch.mode).toBe("tavern")
    expect(branch.forkedFromSnapshotId).toBe(ch1.id)
    expect(store.countVariableBlobs()).toBe(blobsBeforeFork)

    // Unchanged user prompt floor reuses exact same variable blob (true Copy-on-Write)
    const f1 = store.appendFloor(branch.id, {
      role: "user",
      content: "我推开客栈二楼雅间。",
    })
    expect(f1.sequence).toBe(1)
    expect(f1.variablesHash).toBe(ch1.variablesHash)
    expect(store.countVariableBlobs()).toBe(blobsBeforeFork)

    // Assistant reply mutates branch variables -> new blob, main stays 100% untouched
    const f2 = store.appendFloor(branch.id, {
      role: "assistant",
      content: "掌柜递出一块令牌，收走五十两定金。",
      patches: [
        { op: "replace", path: "/gold", value: 100 },
        { op: "replace", path: "/flags/allied", value: true },
      ],
    })
    expect(f2.sequence).toBe(2)
    expect(store.countVariableBlobs()).toBe(blobsBeforeFork + 1)
    expect(store.getBranchHead(MAIN_BRANCH_ID).variables.gold).toBe(150)
    expect(getVariableByPath(store.getBranchHead(MAIN_BRANCH_ID).variables, "flags.allied")).toBe(false)

    // Verify branch archive synced to 追踪/branches/
    expect(existsSync(join(projectRoot, "追踪", "branches", "rehearsal-tavern-1.json"))).toBe(true)

    store.close()
  })

  test("supports swipes with per-swipe variable state, editing, floor range extraction, and safe rollback", () => {
    const store = new StoryStateStore({
      inMemory: true,
      initialVariables: { hp: 100, mood: "平静", clues: [] },
    })

    const baseHead = store.getBranchHead(MAIN_BRANCH_ID)
    const rehearsal = store.forkBranch(baseHead.id, "swipe-test")

    const f1 = store.appendFloor(rehearsal.id, {
      role: "user",
      content: "拔剑试探黑衣人。",
    })
    const f2 = store.appendFloor(rehearsal.id, {
      role: "assistant",
      content: "黑衣人反手一掌击中肩头。",
      patches: [
        { op: "replace", path: "/hp", value: 70 },
        { op: "replace", path: "/mood", value: "重伤" },
      ],
    })

    // Add swipe 1 (alternate generation where player dodges and finds a clue)
    const afterSwipeAdd = store.addSwipe(f2.id, {
      content: "你侧身避开掌风，削落对方腰间玉佩。",
      patches: [
        { op: "replace", path: "/hp", value: 95 },
        { op: "add", path: "/clues/-", value: "黑衣玉佩" },
      ],
    })
    expect(afterSwipeAdd.activeSwipeIndex).toBe(1)
    expect(afterSwipeAdd.variables.hp).toBe(95)
    expect(afterSwipeAdd.variables.clues).toEqual(["黑衣玉佩"])

    // Switch back to swipe 0 -> restores swipe 0's hp=70 & empty clues
    const backTo0 = store.switchSwipe(f2.id, 0)
    expect(backTo0.activeSwipeIndex).toBe(0)
    expect(backTo0.variables.hp).toBe(70)
    expect(backTo0.variables.clues).toEqual([])

    // Switch forward to swipe 1 & edit content
    store.switchSwipe(f2.id, 1)
    const edited = store.editNodeContent(f2.id, "你侧身避开掌风，夺下对方腰间半块玄铁玉佩。")
    expect(edited.swipes[1].content).toContain("玄铁玉佩")

    const f3 = store.appendFloor(rehearsal.id, {
      role: "assistant",
      content: "黑衣人见状转身遁入夜色。",
      patches: [{ op: "replace", path: "/mood", value: "警觉" }],
    })

    // Extract floors 1..3 for outline/prose distillation
    const extracted = store.extractFloorRange(rehearsal.id, 1, 3)
    expect(extracted.messages.length).toBe(3)
    expect(extracted.messages[1].content).toContain("玄铁玉佩")
    expect(extracted.startVariables.hp).toBe(100)
    expect(extracted.endVariables.hp).toBe(95)
    expect(extracted.endVariables.clues).toEqual(["黑衣玉佩"])
    expect(extracted.variableDiff.length).toBeGreaterThan(0)
    expect(extracted.suggestedOutlineSeed).toContain("剧场提炼细纲种子")

    // Fork child branch at f3 before rolling back parent branch -> pruneOrphans must protect f3!
    const childBranch = store.forkBranch(f3.id, "child-from-f3")
    const rolled = store.rollbackBranch(rehearsal.id, f1.id, { pruneOrphans: true })
    expect(rolled.id).toBe(f1.id)
    expect(store.getBranchHead(rehearsal.id).id).toBe(f1.id)
    // Child branch still intact because DAG GC protected reachable snapshots
    expect(store.getSnapshot(f3.id)).not.toBeNull()
    expect(store.getBranchHead(childBranch.id).id).toBe(f3.id)

    store.close()
  })

  test("merges variables to main with 3-way LCA diff, conflict detection, and resolution strategies", () => {
    const store = new StoryStateStore({
      inMemory: true,
      initialVariables: {
        position: { volume: 1, chapter: 1, scene: "书院" },
        characters: {
          主角: { location: "书院", hp: 100, reputation: 10 },
          师姐: { location: "藏书阁", affinity: 20 },
        },
        shared_flag: "base",
      },
    })

    const baseHead = store.getBranchHead(MAIN_BRANCH_ID)

    // Fork tavern rehearsal branch
    const branch = store.forkBranch(baseHead.id, "arc-rehearsal")

    // Main advances chapter 2 (changes main-only field `reputation` and overlapping `shared_flag`)
    store.commitChapterSnapshot({
      chapterNumber: 2,
      title: "书院风波",
      content: "主线推进。",
      patches: [
        { op: "replace", path: "/characters/主角/reputation", value: 35 },
        { op: "replace", path: "/shared_flag", value: "main-choice" },
      ],
    })

    // Tavern branch advances (changes branch-only field `affinity` and overlapping `shared_flag`)
    store.appendFloor(branch.id, {
      role: "assistant",
      content: "与师姐并肩解开残阵。",
      patches: [
        { op: "replace", path: "/characters/师姐/affinity", value: 65 },
        { op: "replace", path: "/shared_flag", value: "branch-choice" },
      ],
    })

    // 1. Default 3-way aborts on unresolved conflict without mutating main
    const conflictResult = store.mergeVariablesToMain(branch.id, "three-way")
    expect(conflictResult.merged).toBe(false)
    expect(conflictResult.conflicts.length).toBe(1)
    expect(conflictResult.conflicts[0]).toMatchObject({
      path: "/shared_flag",
      baseValue: "base",
      mainValue: "main-choice",
      branchValue: "branch-choice",
      resolution: "unresolved",
    })
    expect(getVariableByPath(store.getBranchHead(MAIN_BRANCH_ID).variables, "characters.师姐.affinity")).toBe(20)

    // 2. Manual conflict resolution merges BOTH non-overlapping edits cleanly!
    const customResolved = store.mergeVariablesToMain(branch.id, "three-way", {
      conflictResolutions: { "/shared_flag": { custom: "combined-choice" } },
      markBranchMerged: false,
    })
    expect(customResolved.merged).toBe(true)
    expect(customResolved.conflicts[0].resolution).toBe("custom")
    const mainVars = store.getBranchHead(MAIN_BRANCH_ID).variables
    expect(getVariableByPath(mainVars, "characters.主角.reputation")).toBe(35)
    expect(getVariableByPath(mainVars, "characters.师姐.affinity")).toBe(65)
    expect(getVariableByPath(mainVars, "shared_flag")).toBe("combined-choice")

    // 3. Test prefer-branch strategy on a second branch
    const branch2 = store.forkBranch(baseHead.id, "prefer-branch-run")
    store.appendFloor(branch2.id, {
      role: "assistant",
      content: "另一条分支的选择。",
      patches: [{ op: "replace", path: "/shared_flag", value: "route-b" }],
    })
    const preferBranchRes = store.mergeVariablesToMain(branch2.id, "prefer-branch")
    expect(preferBranchRes.merged).toBe(true)
    expect(store.getBranchHead(MAIN_BRANCH_ID).variables.shared_flag).toBe("route-b")
    expect(store.resolveBranch(branch2.id).status).toBe("merged")

    // 4. Test prefer-main & abort-on-conflict on a third branch
    const branch3 = store.forkBranch(baseHead.id, "prefer-main-run")
    store.appendFloor(branch3.id, {
      role: "assistant",
      content: "第三条分支同时修改冲突键与独立键。",
      patches: [
        { op: "replace", path: "/shared_flag", value: "route-c" },
        { op: "add", path: "/characters/师姐/new_item", value: "青玉佩" },
      ],
    })
    const aborted = store.mergeVariablesToMain(branch3.id, "abort-on-conflict")
    expect(aborted.merged).toBe(false)
    expect(aborted.conflicts[0].path).toBe("/shared_flag")

    const preferMainRes = store.mergeVariablesToMain(branch3.id, "prefer-main")
    expect(preferMainRes.merged).toBe(true)
    expect(store.getBranchHead(MAIN_BRANCH_ID).variables.shared_flag).toBe("route-b")
    expect(getVariableByPath(store.getBranchHead(MAIN_BRANCH_ID).variables, "characters.师姐.new_item")).toBe(
      "青玉佩",
    )

    store.close()
  })

  test("returns earliest variable state and exports clean self-contained SQLite snapshot via VACUUM INTO", () => {
    const projectDir = makeProjectDir()
    const exportDir = makeProjectDir()
    const initialVars: VariableTree = {
      position: { volume: 1, chapter: 0, scene: "初始客栈" },
      gold: 50,
      reputation: 0,
    }

    const store = new StoryStateStore({
      projectRoot: projectDir,
      initialVariables: initialVars,
      autoSyncFiles: true,
    })

    const ch1 = store.commitChapterSnapshot({
      chapterNumber: 1,
      title: "风云初起",
      content: "第一章正文。",
      patches: [
        { op: "replace", path: "/position/chapter", value: 1 },
        { op: "replace", path: "/gold", value: 250 },
      ],
    })

    const summaries = new SummaryEngine(store)
    summaries.recordChapterSummary({
      branchId: MAIN_BRANCH_ID,
      volumeNumber: 1,
      chapterNumber: 1,
      title: "风云初起",
      content: "主角在初始客栈获得关键线索并积攒盘缠。",
      keyFacts: ["获得盘缠250两"],
      sourceSnapshotIds: [ch1.id],
    })

    const altBranch = store.forkBranch(ch1.id, "dark-route", { mode: "tavern" })
    store.appendFloor(altBranch.id, {
      role: "assistant",
      content: "暗线结局分歧。",
      patches: [{ op: "replace", path: "/reputation", value: -40 }],
    })

    // Earliest variable state must remain the initial root snapshot, NOT the mutated head
    expect(store.getEarliestVariables()).toEqual(initialVars)
    expect(store.getBranchHead(MAIN_BRANCH_ID).variables.gold).toBe(250)

    // Export clean standalone SQLite file while store is open in WAL mode
    const exportedDbPath = join(exportDir, "追踪", "state.db")
    store.exportSnapshotToFile(exportedDbPath)
    store.close()

    expect(existsSync(exportedDbPath)).toBe(true)
    expect(existsSync(`${exportedDbPath}-wal`)).toBe(false)
    expect(existsSync(`${exportedDbPath}-shm`)).toBe(false)

    // Open exported DB in fresh workspace and verify full fidelity (variables, summaries, branches)
    const restored = new StoryStateStore({ projectRoot: exportDir, autoSyncFiles: true })
    expect(restored.getEarliestVariables()).toEqual(initialVars)
    expect(restored.getBranchHead(MAIN_BRANCH_ID).variables.gold).toBe(250)
    expect(restored.listBranches().map((b) => b.name)).toEqual(["main", "dark-route"])
    expect(restored.getBranchHead("dark-route").variables.reputation).toBe(-40)
    expect(restored.listSummaries(MAIN_BRANCH_ID)).toHaveLength(1)
    expect(restored.listSummaries(MAIN_BRANCH_ID)[0].title).toBe("风云初起")
    restored.close()
  })
})
