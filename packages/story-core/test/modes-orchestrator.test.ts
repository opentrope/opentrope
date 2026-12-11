/**
 * Tests for 3-Mode Primary Orchestrator (`plan`, `write`, `tavern`),
 * strict PlanWriteGuard blocking mutations under `正文/`, multi-perspective review,
 * and tavern CoW fork -> distill outline / polish chapter / merge variables to main.
 */

import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { StoryStateStore, createDefaultNovelSchema } from "@opentrope/story-state"
import {
  ConcurrentPresetRouter,
  PlanWriteGuard,
  PrimaryModeOrchestrator,
  ScopedPromptAssembler,
  StreamToDiskPipeline,
  WriteGuardError,
  createStoryStateBridge,
  type LlmStreamAdapter,
} from "../src/index.ts"

describe("PlanWriteGuard", () => {
  test("strictly blocks all mutation channels targeting 正文/ in plan mode while allowing 设定/ & 大纲/", () => {
    const bookRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-guard-"))
    fs.mkdirSync(path.join(bookRoot, "设定"), { recursive: true })
    fs.mkdirSync(path.join(bookRoot, "大纲"), { recursive: true })
    fs.mkdirSync(path.join(bookRoot, "正文"), { recursive: true })

    try {
      const guard = new PlanWriteGuard(bookRoot)

      // Allowed in plan mode: 设定/ & 大纲/
      expect(guard.evaluate("plan", "设定/题材定位.md", "write").allowed).toBe(true)
      expect(guard.evaluate("plan", "大纲/细纲_第001章.md", "edit").allowed).toBe(true)

      // Blocked direct write/edit/delete to 正文/
      expect(() => guard.guardToolInvocation("plan", "write", { path: "正文/第001章.md" })).toThrow(
        WriteGuardError,
      )
      expect(() =>
        guard.guardToolInvocation("plan", "edit", { filePath: "设定/../正文/第002章.md" }),
      ).toThrow(WriteGuardError)

      // Blocked unified patch moving a file into 正文/
      expect(() =>
        guard.guardToolInvocation("plan", "patch", {
          patchText: "*** Update File: 大纲/draft.md\n*** Move to: 正文/第001章.md\n",
        }),
      ).toThrow(WriteGuardError)

      // Blocked shell redirection / mv / rm targeting 正文/
      expect(() =>
        guard.guardToolInvocation("plan", "shell", {
          command: "echo 'chapter prose' > 正文/第001章.md",
        }),
      ).toThrow(WriteGuardError)
      expect(() =>
        guard.guardToolInvocation("plan", "shell", {
          command: "mv 大纲/temp.md 正文/第001章.md",
        }),
      ).toThrow(WriteGuardError)

      // Symlink pointing into 正文/ MUST also be blocked!
      const symlinkPath = path.join(bookRoot, "设定", "sneaky-link")
      fs.symlinkSync(path.join(bookRoot, "正文"), symlinkPath)
      expect(() =>
        guard.guardToolInvocation("plan", "write", {
          path: path.join(symlinkPath, "第003章.md"),
        }),
      ).toThrow(WriteGuardError)

      // Allowed in write mode
      expect(guard.evaluate("write", "正文/第001章.md", "write").allowed).toBe(true)

      // Direct write to 正文/ blocked in tavern mode unless authorizedPromotion
      expect(guard.evaluate("tavern", "正文/第001章.md", "write").allowed).toBe(false)
      expect(
        guard.evaluate("tavern", "正文/第001章.md", "write", { authorizedPromotion: true }).allowed,
      ).toBe(true)
    } finally {
      fs.rmSync(bookRoot, { recursive: true, force: true })
    }
  })
})

describe("PrimaryModeOrchestrator (plan -> write -> tavern promotion lifecycle)", () => {
  test("end-to-end 3-mode workflow with live SQLite StoryStateStore", async () => {
    const bookRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-orch-"))
    const store = new StoryStateStore({
      projectRoot: bookRoot,
      initialVariables: createDefaultNovelSchema({
        position: { volume: 1, chapter: 0, story_time: "惊蛰夜", scene: "古渡口" },
      }) as unknown as Record<string, never>,
    })

    try {
      const stateBridge = createStoryStateBridge(store)
      const router = new ConcurrentPresetRouter()
      const assembler = new ScopedPromptAssembler({
        presetRouter: router,
        storyState: stateBridge,
      })

      const mockLlm: LlmStreamAdapter = {
        async *stream(req) {
          const mode = req.metadata?.mode
          if (mode === "tavern") {
            yield {
              delta:
                '老船夫收起竹篙，压低声音道：“今夜江面起雾，官船不会靠岸。”\n<UpdateVariable>[{"op":"replace","path":"/position/scene","value":"迷雾渡口"}]</UpdateVariable>',
            }
          } else {
            yield {
              delta:
                "惊蛰夜雨倾盆，渡口孤灯摇曳。林策披着蓑衣踏上湿滑石阶，怀里紧攥那枚残缺铜符。\n“来得倒准时。”石亭阴影里走出一名披甲卫士。",
            }
          }
        },
      }

      const pipeline = new StreamToDiskPipeline({
        assembler,
        llm: mockLlm,
        storyState: stateBridge,
      })

      const orchestrator = new PrimaryModeOrchestrator({
        bookRoot,
        initialMode: "plan",
        pipeline,
        storyState: stateBridge,
      })

      // 1. PLAN MODE: Initialize workspace, write outline, verify 正文/ is blocked
      const init = orchestrator.plan.initializeBookWorkspace({
        bookTitle: "霜渡纪",
        genre: "历史架空权谋",
        platform: "起点",
        coreTrope: "孤舟密符掀翻漕运暗账",
        synopsis: "主角林策凭半枚铜符追查漕运奇案。",
      })
      expect(init.createdFiles.length).toBeGreaterThanOrEqual(3)

      const ch1Outline = orchestrator.plan.writeChapterOutline({
        chapterNumber: 1,
        chapterTitle: "惊蛰孤渡",
        coreEvent: "林策雨夜赴约古渡口接头",
        openingHook: "惊蛰暴雨中铜符发烫",
        closingHook: "石亭阴影走出披甲卫士",
        plotBeats: [
          { beat: "雨夜抵达古渡口", characters: ["林策"], outcome: "确认无人尾随" },
          { beat: "披甲卫士现身接头", characters: ["林策", "卫士"], outcome: "暗潮初显" },
        ],
      })
      expect(fs.existsSync(ch1Outline)).toBe(true)
      expect(() =>
        orchestrator.guardToolExecution("write", { path: "正文/第001章_惊蛰孤渡.md" }),
      ).toThrow(WriteGuardError)

      // 2. WRITE MODE: Draft Chapter 1 + run multi-perspective review (full + solo fallback)
      orchestrator.switchMode("write")
      const draft = await orchestrator.write.draftChapter({
        chapterNumber: 1,
        chapterTitle: "惊蛰孤渡",
        providerId: "newapi",
        modelId: "gemini-2.5-pro",
      })
      expect(fs.existsSync(draft.outputPath)).toBe(true)
      expect(draft.snapshotId).toBeDefined()

      const fullReview = await orchestrator.write.runMultiPerspectiveReview({
        mode: "full",
        targetFiles: [draft.outputPath],
        availableSubagents: new Set([
          "story-architect",
          "character-designer",
          "narrative-writer",
          "consistency-checker",
        ]),
        runner: async (subagent) =>
          subagent === "consistency-checker"
            ? [
                {
                  severity: "S3",
                  category: "consistency",
                  location: `${draft.outputPath}:2`,
                  evidence: "披甲卫士",
                  issue: "建议补充卫士所属卫所标记",
                  fix: "补充护臂徽记细节",
                  reviewer: subagent,
                },
              ]
            : [],
      })
      expect(fullReview.actualMode).toBe("full")
      expect(fullReview.reviewersInvoked.length).toBe(4)
      expect(fullReview.verdict).toBe("APPROVE")

      // Automatic solo fallback when required subagent missing
      const degradedReview = await orchestrator.write.runMultiPerspectiveReview({
        mode: "full",
        targetFiles: [draft.outputPath],
        availableSubagents: new Set(["story-architect"]),
        runner: async () => [],
      })
      expect(degradedReview.actualMode).toBe("solo")
      expect(degradedReview.degradedReason).toContain("Missing reviewer subagents")

      // 3. TAVERN MODE: CoW fork from Ch1 snapshot -> RP turns -> distill outline, polish chapter, merge vars
      orchestrator.switchMode("tavern")
      const { branchId } = await orchestrator.tavern!.forkRehearsalBranch(
        draft.snapshotId!,
        "rehearsal-ch2",
      )
      orchestrator.setActiveBranchId(branchId)

      const turn = await orchestrator.tavern!.playInteractiveTurn({
        branchId,
        providerId: "zhipu",
        modelId: "glm-4.7",
        userSpeaker: "林策",
        userInput: "我举起灯笼照向江面，询问老船夫今夜可有官船经过。",
      })
      expect(turn.assistantTurn.settlement?.track).toBe("inline")

      // Confirm isolation: `main` still says 古渡口 while `rehearsal-ch2` moved to 迷雾渡口
      const mainVarsBefore = await stateBridge.getLatestVariables("main")
      const branchVars = await stateBridge.getLatestVariables(branchId)
      expect((mainVarsBefore.position as Record<string, unknown>).scene).toBe("古渡口")
      expect((branchVars.position as Record<string, unknown>).scene).toBe("迷雾渡口")

      // Promotion #1: Distill floor range -> 大纲/细纲_第002章.md
      const distilled = await orchestrator.tavern!.distillFloorsToOutline({
        branchId,
        fromFloor: 1,
        toFloor: 2,
        chapterNumber: 2,
        chapterTitle: "迷雾老渡",
      })
      expect(fs.existsSync(distilled.outlinePath)).toBe(true)
      expect(distilled.outlineMarkdown).toContain("第2章细纲：迷雾老渡")
      expect(distilled.floorCount).toBe(2)

      // Promotion #2: Polish floors -> 正文/第002章_迷雾老渡.md
      const polished = await orchestrator.tavern!.polishFloorsToChapter({
        branchId,
        fromFloor: 1,
        toFloor: 2,
        chapterNumber: 2,
        chapterTitle: "迷雾老渡",
        pov: "third",
        protagonistName: "林策",
      })
      expect(fs.existsSync(polished.chapterPath)).toBe(true)
      expect(polished.chapterMarkdown).toContain("## 第2章 迷雾老渡")

      // Promotion #3: Merge branch variables back into main
      const merged = await orchestrator.tavern!.mergeBranchVariablesToMain(branchId, "three_way")
      expect(merged.mergedPaths).toContain("/position/scene")
      const mainVarsAfter = await stateBridge.getLatestVariables("main")
      expect((mainVarsAfter.position as Record<string, unknown>).scene).toBe("迷雾渡口")
    } finally {
      store.close()
      fs.rmSync(bookRoot, { recursive: true, force: true })
    }
  })
})
