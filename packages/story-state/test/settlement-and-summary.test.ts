import { describe, expect, test } from "bun:test"
import {
  DualTrackSettler,
  MAIN_BRANCH_ID,
  StoryStateStore,
  SummaryEngine,
  completeLogisticsSettlement,
  createDefaultNovelSchema,
  estimateTokens,
  getVariableByPath,
  parseLogisticsSettlementResponse,
  type VariableTree,
} from "../src/index.ts"

describe("Adaptive Dual-Track Settlement", () => {
  test("Track A: commits tavern inline <UpdateVariable> patches with zero Logistics calls", async () => {
    const store = new StoryStateStore({
      inMemory: true,
      initialVariables: { stat_data: { 体力: 80, 地点: "旧城" } },
    })
    const base = store.getBranchHead(MAIN_BRANCH_ID)
    const branch = store.forkBranch(base.id, "tavern-inline")
    const settler = new DualTrackSettler(store)

    let logisticsCalled = 0
    const res = await settler.settleTurn({
      mode: "tavern",
      branchId: branch.id,
      rawText: `他在石阶前驻足片刻，转身进入古塔。\n<UpdateVariable>[{"op":"replace","path":"/stat_data/地点","value":"古塔一层"},{"op":"replace","path":"/stat_data/体力","value":72}]</UpdateVariable>`,
      logisticsExecutor: () => {
        logisticsCalled++
        return "{}"
      },
    })

    expect(res.track).toBe("inline")
    expect(logisticsCalled).toBe(0)
    expect(res.strippedText).toBe("他在石阶前驻足片刻，转身进入古塔。")
    expect(getVariableByPath(res.variables, "stat_data.地点")).toBe("古塔一层")
    expect(getVariableByPath(res.variables, "stat_data.体力")).toBe(72)
    expect(res.snapshot?.branchId).toBe(branch.id)
    expect(getVariableByPath(store.getBranchHead(branch.id).variables, "stat_data.地点")).toBe("古塔一层")
    store.close()
  })

  test("Track B: falls back to Logistics Model for legacy ===【...】=== status blocks or failed inline patches", async () => {
    const store = new StoryStateStore({
      inMemory: true,
      initialVariables: { stat_data: { 灵力: 50, 地点: "山门" } },
    })
    const branch = store.forkBranch(store.getBranchHead(MAIN_BRANCH_ID).id, "tavern-legacy")
    const settler = new DualTrackSettler(store)

    const legacyReply = `钟声响彻云海，他御风掠过悬崖。

===【当前状态】===
地点：藏剑崖
灵力：35
======`

    let capturedPrompt = ""
    const res = await settler.settleTurn({
      mode: "tavern",
      branchId: branch.id,
      rawText: legacyReply,
      logisticsExecutor: (prompt) => {
        capturedPrompt = prompt.userPrompt
        return `<think>解析状态栏变化</think>
\`\`\`json
{
  "patches": [
    {"op": "replace", "path": "/stat_data/地点", "value": "藏剑崖"},
    {"op": "replace", "path": "/stat_data/灵力", "value": 35}
  ],
  "summary": {
    "title": "御风登崖",
    "text": "主角听闻钟声，耗费灵力御风抵达藏剑崖。",
    "keyFacts": ["抵达藏剑崖", "灵力降至35"]
  }
}
\`\`\``
      },
    })

    expect(res.track).toBe("logistics")
    expect(res.hasLegacyStatusBlock).toBe(true)
    expect(capturedPrompt).toContain("藏剑崖")
    expect(res.strippedText).toBe("钟声响彻云海，他御风掠过悬崖。")
    expect(getVariableByPath(res.variables, "stat_data.地点")).toBe("藏剑崖")
    expect(getVariableByPath(res.variables, "stat_data.灵力")).toBe(35)
    expect(res.summaryRecord?.level).toBe("floor_micro")

    // Test broken inline patch safely falling back to Logistics track
    const fallbackRes = await settler.settleTurn({
      mode: "tavern",
      branchId: branch.id,
      rawText: `尝试破门。<UpdateVariable>[{"op":"test","path":"/stat_data/灵力","value":999}]</UpdateVariable>`,
      logisticsExecutor: () =>
        JSON.stringify({
          patches: [{ op: "replace", path: "/stat_data/灵力", value: 30 }],
        }),
    })
    expect(fallbackRes.track).toBe("logistics")
    expect(fallbackRes.inlineFallbackError).toBeDefined()
    expect(getVariableByPath(fallbackRes.variables, "stat_data.灵力")).toBe(30)

    store.close()
  })

  test("Track B (write mode): protects chapter prose and supports async two-phase logistics-pending completion", async () => {
    const initial = createDefaultNovelSchema({
      position: { volume: 1, chapter: 1, story_time: "霜降", scene: "驿站" },
      next_chapter_commitments: ["查明驿卒遇袭原因"],
    })
    const store = new StoryStateStore({
      inMemory: true,
      initialVariables: initial as unknown as VariableTree,
    })
    const settler = new DualTrackSettler(store)

    // Even if stray tags or status blocks appear, write mode ALWAYS uses Track B and strips noise
    const chapterDraft = `第三千字长章正文，风雪扑打在驿站窗棂上。\n\n===【状态栏】===\n场景：荒郊破庙\n======`
    const pending = await settler.settleTurn({
      mode: "write",
      chapterNumber: 2,
      volumeNumber: 1,
      sceneTitle: "雪夜孤庙",
      rawText: chapterDraft,
    })

    expect(pending.track).toBe("logistics-pending")
    expect(pending.strippedText).toBe("第三千字长章正文，风雪扑打在驿站窗棂上。")
    expect(pending.prompt?.mode).toBe("write")
    expect(pending.prompt?.legacyStatusBlocks.length).toBe(1)

    const mockLogisticsOutput = JSON.stringify({
      patches: [
        { op: "replace", path: "/position/chapter", value: 2 },
        { op: "replace", path: "/position/scene", value: "荒郊破庙" },
      ],
      summary: {
        title: "雪夜孤庙",
        text: "主角追查驿卒遇袭痕迹至荒郊破庙，与神秘证人会面。",
        keyFacts: ["发现破庙密道", "锁定幕后主使线索"],
      },
      nextCommitments: ["次日清晨潜入县衙档案房"],
    })

    const finalized = completeLogisticsSettlement(pending, mockLogisticsOutput, {
      binding: { store },
      chapterNumber: 2,
      volumeNumber: 1,
      sceneTitle: "雪夜孤庙",
    })

    expect(finalized.track).toBe("logistics")
    expect(getVariableByPath(finalized.variables, "position.chapter")).toBe(2)
    expect(getVariableByPath(finalized.variables, "position.scene")).toBe("荒郊破庙")
    expect(getVariableByPath(finalized.variables, "next_chapter_commitments")).toEqual([
      "次日清晨潜入县衙档案房",
    ])
    expect(finalized.snapshot?.kind).toBe("chapter")
    expect(finalized.summaryRecord?.level).toBe("chapter")
    expect(store.listSummaries(MAIN_BRANCH_ID, "chapter").length).toBe(1)

    expect(() => parseLogisticsSettlementResponse("not json at all")).toThrow()
    store.close()
  })
})

describe("Hierarchical Plot Summary Engine", () => {
  test("rolls up chapters into volume summaries and recalls within strict token budgets", () => {
    const store = new StoryStateStore({ inMemory: true })
    const summaries = new SummaryEngine(store)

    // Volume 1: Chapters 1-4
    for (let ch = 1; ch <= 4; ch++) {
      summaries.recordChapterSummary({
        volumeNumber: 1,
        chapterNumber: ch,
        title: `第一卷第${ch}章`,
        content: `第${ch}章详细剧情推进，主角在边城完成第${ch}次情报交锋并识破伪装。`,
        keyFacts: [`第一卷关键节点${ch}`],
      })
    }

    const vol1 = summaries.rollupVolumeDeterministically(MAIN_BRANCH_ID, 1, {
      title: "边城暗涌",
    })
    expect(vol1.level).toBe("volume")
    expect(vol1.fromChapter).toBe(1)
    expect(vol1.toChapter).toBe(4)

    // Volume 2: Chapters 5-8
    for (let ch = 5; ch <= 8; ch++) {
      summaries.recordChapterSummary({
        volumeNumber: 2,
        chapterNumber: ch,
        title: `第二卷第${ch}章`,
        content: `第${ch}章深入京城朝堂，围绕户部账册展开多方博弈，局势陡然紧张。`,
        keyFacts: [`京城博弈节点${ch}`],
      })
    }

    // Floor micro-summary for ongoing scene
    summaries.recordFloorMicroSummary({
      branchId: MAIN_BRANCH_ID,
      fromFloor: 1,
      toFloor: 4,
      title: "茶楼密谈",
      content: "主角与线人在茶楼对暗号，确认了夜晚交接地点。",
      keyFacts: ["约定亥时西市接头"],
    })

    // Generous budget: includes volume 1 rollup (deduplicating ch 1-4!), recent ch 6-8, ch 5, and micro-summary
    const fullRecall = summaries.recallSummaries(MAIN_BRANCH_ID, {
      maxTokens: 1200,
      recentChapterCount: 3,
      includeMicroSummaries: true,
    })
    expect(fullRecall.totalTokens).toBeLessThanOrEqual(1200)
    expect(fullRecall.breakdown.volumeCount).toBe(1)
    expect(fullRecall.breakdown.microCount).toBe(1)
    // Chapters 1-4 should be rolled up into vol1 rather than duplicated individually
    const recalledChapterNums = fullRecall.items
      .filter((i) => i.level === "chapter")
      .map((i) => i.chapterNumber)
    expect(recalledChapterNums).toContain(8)
    expect(recalledChapterNums).toContain(7)
    expect(recalledChapterNums).toContain(6)
    expect(recalledChapterNums).not.toContain(1)
    expect(recalledChapterNums).not.toContain(2)

    // Verify chronological section order: volume appears before chapters, micro appears last
    const volIdx = fullRecall.formattedText.indexOf("【第 1 卷总览】")
    const ch8Idx = fullRecall.formattedText.indexOf("【第 8 章】")
    const microIdx = fullRecall.formattedText.indexOf("【剧场分段")
    expect(volIdx).toBeGreaterThanOrEqual(0)
    expect(ch8Idx).toBeGreaterThan(volIdx)
    expect(microIdx).toBeGreaterThan(ch8Idx)

    // Strict tight token budget enforcement
    const tightBudget = 90
    const tightRecall = summaries.recallSummaries(MAIN_BRANCH_ID, {
      maxTokens: tightBudget,
      recentChapterCount: 2,
    })
    expect(tightRecall.totalTokens).toBeLessThanOrEqual(tightBudget)
    expect(estimateTokens(tightRecall.formattedText)).toBeLessThanOrEqual(tightBudget)
    expect(tightRecall.items.length).toBeGreaterThan(0)

    store.close()
  })
})
