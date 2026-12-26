/**
 * @opentrope/story-core — Automated Full-Chain End-to-End QA Suite (W6)
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Exercises the COMPLETE wired OpenTrope runtime end-to-end with 100% synthetic
 * fixtures and deterministic scripted/local mock providers:
 * 1. CLI + HTTP/SSE + StoryCore + StoryState + TavernCompat + OpenTropeHooks full chain:
 *    init -> import-card (CCv3 PNG) + import-preset + import-chat (.jsonl) ->
 *    plan outline & physical write block on 正文/ ->
 *    write Stream-to-Disk chapter (host tools unmounted, regex stripped, disk output) ->
 *    Logistics async variable settlement & summary ->
 *    tavern CoW fork + RP turns + swipe + non-destructive switch overlay ->
 *    distill floors to outline + merge variables back to main ->
 *    export-card back to CCv3 PNG & verify lossless round-trip!
 * 2. Native 13 `/story*` builtin skill discovery, 7 writing subagents & `providerID/modelID` 3-tier slot routing.
 * 3. Real `OpenCodeLlmAdapter` across all 3 wire protocols (`/v1`, `/v1/responses`, `/v1beta`)
 *    with deterministic exponential-backoff retry verification under simulated HTTP 429s.
 */

import { afterEach, describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { StoryStateStore, createDefaultNovelSchema } from "@opentrope/story-state"
import { decodeCardFromPng } from "@opentrope/tavern-compat"
import {
  BUILTIN_SKILLS,
  BUILTIN_SUBAGENTS,
  ConcurrentPresetRouter,
  PrimaryModeOrchestrator,
  ScopedPromptAssembler,
  StreamToDiskPipeline,
  WriteGuardError,
  checkChapterFile,
  createStoryStateBridge,
  createTavernCompatBridge,
  detectAiPatterns,
  type CharacterCardV3Document,
  type TavernPresetDocument,
} from "../../src/index.ts"
import {
  SYNTHETIC_BOOK_TITLE,
  SYNTHETIC_CHARACTER,
  SYNTHETIC_PROTAGONIST,
  buildSyntheticCardDocument,
  buildSyntheticCardPng,
  buildSyntheticJsonlChat,
  buildSyntheticPreset,
} from "./fixtures.ts"
import { ScriptedMockProvider, startMockThreeProtocolGateway, type RunningMockGateway } from "./mock-provider.ts"
import {
  loadCoreAgent,
  loadCoreOpenTrope,
  loadCoreSkillPlugin,
  loadCoreSubagentCompletion,
  runOpenTropeCli,
  startRealOpenTropeHttpServer,
  type OpenTropeSseEventDto,
  type RunningOpenTropeServer,
} from "./runtime-loader.ts"

const tempDirs: string[] = []
const runningServers: RunningOpenTropeServer[] = []
const runningGateways: RunningMockGateway[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 4000, label = "condition"): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`)
}

afterEach(async () => {
  const core = await loadCoreOpenTrope()
  await core.waitForPendingSettlements()
  core.setOpenTropeServiceLlmHooks({})
  core.OpenTropeHooks.clear()

  while (runningServers.length > 0) {
    await runningServers.pop()!.stop()
  }
  while (runningGateways.length > 0) {
    runningGateways.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("OpenTrope W6 Full-Chain E2E (Wired Runtime + HTTP/SSE + CLI + Mock Provider)", () => {
  test(
    "executes complete init -> import assets -> plan -> write Stream-to-Disk -> Logistics -> tavern CoW fork/swipe -> distill/merge -> export-card PNG round-trip",
    async () => {
      const core = await loadCoreOpenTrope()
      const bookDir = makeTempDir("opentrope-e2e-book-")
      const chatImportDir = makeTempDir("opentrope-e2e-chat-")
      const fixturesDir = makeTempDir("opentrope-e2e-fixtures-")
      const exportDir = makeTempDir("opentrope-e2e-export-")
      const isolatedHome = makeTempDir("opentrope-e2e-home-")

      const isolatedEnv = {
        HOME: isolatedHome,
        XDG_CONFIG_HOME: path.join(isolatedHome, ".config"),
        XDG_DATA_HOME: path.join(isolatedHome, ".local", "share"),
        XDG_CACHE_HOME: path.join(isolatedHome, ".cache"),
        XDG_STATE_HOME: path.join(isolatedHome, ".local", "state"),
      }

      // Materialize 100% synthetic fixture files on disk
      const cardPngPath = path.join(fixturesDir, "wen-nanzhi.png")
      const presetJsonPath = path.join(fixturesDir, "synthetic-novel-flow.preset.json")
      const chatJsonlPath = path.join(fixturesDir, "synthetic-rp-session.jsonl")
      fs.writeFileSync(cardPngPath, buildSyntheticCardPng())
      fs.writeFileSync(presetJsonPath, JSON.stringify(buildSyntheticPreset(), null, 2), "utf-8")
      fs.writeFileSync(chatJsonlPath, buildSyntheticJsonlChat(), "utf-8")

      // Start real `@opencode/server` OpenTrope HTTP + SSE routes
      const server = await startRealOpenTropeHttpServer()
      runningServers.push(server)
      const client = core.createOpenTropeClient({ baseUrl: server.url, defaultDir: bookDir })

      const sseEvents: OpenTropeSseEventDto[] = []
      const sseSub = client.subscribeEvents({
        dir: bookDir,
        onEvent: (event) => sseEvents.push(event),
      })

      try {
        await waitForCondition(
          () => sseEvents.some((e) => e.type === "opentrope.connected"),
          4000,
          "SSE opentrope.connected",
        )

        // -------------------------------------------------------------------
        // 1. CLI `opentrope init`
        // -------------------------------------------------------------------
        const initRes = await runOpenTropeCli(
          [
            "init",
            SYNTHETIC_BOOK_TITLE,
            "--genre",
            "悬疑权谋",
            "--platform",
            "起点",
            "--mode",
            "long",
            "--protagonist",
            SYNTHETIC_PROTAGONIST,
            "--dir",
            bookDir,
            "--standalone",
            "--json",
          ],
          { cwd: bookDir, env: isolatedEnv },
        )
        expect(initRes.exitCode).toBe(0)
        const initJson = JSON.parse(initRes.stdout) as { ok: boolean; title: string; stateDbPath?: string }
        expect(initJson.ok).toBe(true)
        expect(initJson.title).toBe(SYNTHETIC_BOOK_TITLE)
        expect(fs.existsSync(path.join(bookDir, "opentrope.json"))).toBe(true)
        expect(fs.existsSync(path.join(bookDir, "追踪", "state.db"))).toBe(true)

        // -------------------------------------------------------------------
        // 2. CLI `import-card` (CCv3 PNG) + `import-preset` + `import-chat` (.jsonl)
        // -------------------------------------------------------------------
        const importCardRes = await runOpenTropeCli(
          [
            "import-card",
            cardPngPath,
            "--dir",
            bookDir,
            "--protagonist",
            SYNTHETIC_PROTAGONIST,
            "--route",
            "0",
            "--standalone",
            "--json",
          ],
          { cwd: bookDir, env: isolatedEnv },
        )
        expect(importCardRes.exitCode).toBe(0)
        const importedCard = JSON.parse(importCardRes.stdout) as {
          ok: boolean
          cards: Array<{ name: string; lorebookEntryCount: number; greetings: unknown[]; regexScriptCount: number }>
          writtenFiles: string[]
        }
        expect(importedCard.ok).toBe(true)
        expect(importedCard.cards.length).toBe(1)
        expect(importedCard.cards[0].name).toBe(SYNTHETIC_CHARACTER)
        expect(importedCard.cards[0].lorebookEntryCount).toBe(6)
        expect(importedCard.cards[0].greetings.length).toBe(3) // first_mes + 2 alternate_greetings
        expect(importedCard.cards[0].regexScriptCount).toBe(1)
        expect(fs.existsSync(path.join(bookDir, "设定", "主角.card.json"))).toBe(true)

        // Verify negative insertion_order (-100) and EJS template survived intact in projected lorebook truth!
        const lorebookFiles = fs
          .readdirSync(path.join(bookDir, "设定", "世界观"))
          .filter((name) => name.endsWith(".lorebook.json"))
        expect(lorebookFiles.length).toBeGreaterThanOrEqual(1)
        const savedLorebook = JSON.parse(
          fs.readFileSync(path.join(bookDir, "设定", "世界观", lorebookFiles[0]), "utf-8"),
        ) as { entries: Array<{ insertion_order: number; content: string }> }
        expect(savedLorebook.entries.some((e) => e.insertion_order === -100 && e.content === "<world_context>")).toBe(
          true,
        )
        expect(savedLorebook.entries.some((e) => e.content.includes("getvar('position.chapter')"))).toBe(true)

        const importPresetRes = await runOpenTropeCli(
          [
            "import-preset",
            presetJsonPath,
            "--provider",
            "test-openai",
            "--model-glob",
            "*glm*",
            "--dir",
            bookDir,
            "--standalone",
            "--json",
          ],
          { cwd: bookDir, env: isolatedEnv },
        )
        expect(importPresetRes.exitCode).toBe(0)
        const importedPreset = JSON.parse(importPresetRes.stdout) as {
          ok: boolean
          savedPath: string
          presetName: string
          binding?: { provider_id: string; model_glob: string; preset: string }
        }
        expect(importedPreset.ok).toBe(true)
        expect(fs.existsSync(importedPreset.savedPath)).toBe(true)
        expect(importedPreset.binding?.provider_id).toBe("test-openai")
        expect(importedPreset.binding?.model_glob).toBe("*glm*")

        // Keep snapshot of raw source preset JSON to verify non-destructive overlays later
        const rawSourcePresetBefore = fs.readFileSync(importedPreset.savedPath, "utf-8")

        // Verify `import-chat` (.jsonl) via real CLI in dedicated workspace
        const importChatRes = await runOpenTropeCli(
          [
            "import-chat",
            chatJsonlPath,
            "--card",
            cardPngPath,
            "--mode",
            "clean_split",
            "--dir",
            chatImportDir,
            "--title",
            "霜灯试戏导入",
            "--protagonist",
            SYNTHETIC_PROTAGONIST,
            "--standalone",
            "--json",
          ],
          { cwd: chatImportDir, env: isolatedEnv },
        )
        expect(importChatRes.exitCode).toBe(0)
        const importedChat = JSON.parse(importChatRes.stdout) as {
          ok: boolean
          restoredFloorCount: number
          chapters: Array<{ filePath: string }>
        }
        expect(importedChat.ok).toBe(true)
        expect(importedChat.restoredFloorCount).toBe(3)
        expect(importedChat.chapters.length).toBeGreaterThanOrEqual(1)
        const importedChapterText = fs.readFileSync(importedChat.chapters[0].filePath, "utf-8")
        expect(importedChapterText).not.toContain("<thinking>")
        expect(importedChapterText).not.toContain("状态面板")
        expect(importedChapterText).not.toContain("<script>")
        expect(importedChapterText).toContain("水门石库的机关图纸就在东城")

        // -------------------------------------------------------------------
        // 3. `plan` Mode Outline + Physical Write Block on `正文/`
        // -------------------------------------------------------------------
        const planModeRes = await client.setMode({ dir: bookDir, mode: "plan" })
        expect(planModeRes.mode).toBe("plan")
        await waitForCondition(
          () => sseEvents.some((e) => e.type === "opentrope.state.updated"),
          3000,
          "SSE opentrope.state.updated (plan)",
        )
        expect(core.PRIMARY_MODE_SPECS.plan.readOnlyGlobs).toContain("正文/**")

        const loadedPreset = JSON.parse(rawSourcePresetBefore) as TavernPresetDocument
        const syntheticCardDoc: CharacterCardV3Document = buildSyntheticCardDocument()
        const mockProvider = new ScriptedMockProvider()

        const store = new StoryStateStore({ projectRoot: bookDir })
        try {
          const stateBridge = createStoryStateBridge(store)
          const tavernBridge = createTavernCompatBridge()
          const presetRouter = new ConcurrentPresetRouter({
            baseDir: bookDir,
            bindings: [{ provider_id: "test-openai", model_glob: "*glm*", preset: importedPreset.savedPath }],
            presets: { [importedPreset.savedPath]: loadedPreset },
            defaultPreset: importedPreset.savedPath,
          })
          const assembler = new ScopedPromptAssembler({
            presetRouter,
            storyState: stateBridge,
            tavernCompat: tavernBridge,
          })
          const pipeline = new StreamToDiskPipeline({
            assembler,
            llm: mockProvider,
            storyState: stateBridge,
            tavernCompat: tavernBridge,
          })
          const orchestrator = new PrimaryModeOrchestrator({
            bookRoot: bookDir,
            initialMode: "plan",
            pipeline,
            storyState: stateBridge,
          })

          // Author Chapter 1 outline in `plan` mode (allowed under `大纲/`)
          const ch1OutlinePath = orchestrator.plan.writeChapterOutline({
            chapterNumber: 1,
            chapterTitle: "霜灯铜钥",
            coreEvent: "陆知秋雨夜携带北闸副钥前往南市钟表行与温南枝接头",
            openingHook: "霜降夜雨中半枚铜钥拍上柜台",
            closingHook: "巡夜仪卫火把转过石桥拐角",
            plotBeats: [
              { beat: "陆知秋入钟表行出示铜钥", characters: [SYNTHETIC_PROTAGONIST, SYNTHETIC_CHARACTER], outcome: "温南枝确认北闸副钥" },
              { beat: "巡夜仪卫逼近南市", characters: [SYNTHETIC_PROTAGONIST, SYNTHETIC_CHARACTER], outcome: "被迫决定退路" },
            ],
          })
          expect(fs.existsSync(ch1OutlinePath)).toBe(true)

          // Verify physical write block on `正文/` via all mutation channels in `plan` mode!
          expect(() =>
            orchestrator.guardToolExecution("write", { path: "正文/第001章_霜灯铜钥.md" }),
          ).toThrow(WriteGuardError)
          expect(() =>
            orchestrator.guardToolExecution("edit", { filePath: "大纲/../正文/第001章_霜灯铜钥.md" }),
          ).toThrow(WriteGuardError)
          expect(() =>
            orchestrator.guardToolExecution("shell", { command: "echo hack > 正文/第001章_霜灯铜钥.md" }),
          ).toThrow(WriteGuardError)

          // -----------------------------------------------------------------
          // 4. `write` Mode Wired Hooks + Stream-to-Disk + Logistics Settlement
          // -----------------------------------------------------------------
          await client.setMode({ dir: bookDir, mode: "write" })
          orchestrator.switchMode("write")

          // Verify real `OpenTropeStoryPlugin` hooks (`transformScopedPrompt` & `beforeCreativeGeneration`)
          const unregister = core.OpenTropeHooks.register(
            "e2e-story-hooks",
            core.createOpenTropeStoryHookHandlers({ getDirectory: () => bookDir }),
          )
          try {
            const creativeTransformed = await core.OpenTropeHooks.runTransformScopedPrompt({
              sessionID: "e2e-sess-1",
              agentID: "narrative-writer",
              mode: "write",
              providerID: "test-openai",
              modelID: "glm-5",
              activeSkills: ["story-long-write"],
              presetBinding: {
                provider_id: "test-openai",
                model_glob: "*glm*",
                preset: importedPreset.savedPath,
              },
              system: ["Write Chapter 1."],
              messages: [{ role: "user", content: "请根据细纲写第1章，突出河道署铜钥悬念。" }],
            })
            expect(creativeTransformed?.applyPreset).toBe(true)

            const creativeDirective = await core.OpenTropeHooks.runBeforeCreativeGeneration({
              sessionID: "e2e-sess-1",
              agentID: "narrative-writer",
              mode: "write",
              providerID: "test-openai",
              modelID: "glm-5",
              presetBinding: {
                provider_id: "test-openai",
                model_glob: "*glm*",
                preset: importedPreset.savedPath,
              },
              hasHostTools: true,
            })
            expect(creativeDirective?.streamToDisk).toBe(true)
            expect(creativeDirective?.unmountHostTools).toBe(true)

            const liveSessionCtx = {
              system: [{ text: "base" }],
              messages: [{ role: "user", content: "draft ch1" }],
              tools: { read: {}, write: {}, edit: {}, patch: {} },
              options: { temperature: 0.7 } as Record<string, unknown>,
            }
            core.applyCreativeTurnToSessionContext(liveSessionCtx, {
              ...creativeDirective!,
              ...(creativeTransformed?.system ? { system: creativeTransformed.system } : {}),
              ...(creativeTransformed?.messages ? { messages: creativeTransformed.messages } : {}),
            })
            expect(liveSessionCtx.tools.write).toBeUndefined()
            expect(liveSessionCtx.tools.edit).toBeUndefined()
            expect(liveSessionCtx.tools.patch).toBeUndefined()
            expect(liveSessionCtx.tools.read).toBeDefined()
            expect(liveSessionCtx.options.temperature).toBe(1.65)

            // Inheriting subagent (`consistency-checker` in `write`) mounts preset in Tool-Safe mode;
            // isolated `build` mode (`buildPreset: "off"`) stays 100% exempt.
            const objTransformed = await core.OpenTropeHooks.runTransformScopedPrompt({
              sessionID: "e2e-sess-2",
              agentID: "consistency-checker",
              mode: "write",
              rootMode: "write",
              sessionKind: "subagent",
              providerID: "test-gemini",
              modelID: "gemini-flash-latest",
              activeSkills: [],
              system: ["Check consistency."],
              messages: [{ role: "user", content: "Audit chapter 1." }],
            })
            expect(objTransformed?.applyPreset).toBe(true)
            expect(objTransformed?.mode).toBe("tool-safe")
            expect(objTransformed?.appendSystem?.length).toBeGreaterThan(0)
            expect(objTransformed?.messages).toBeUndefined()

            const buildExemptTransformed = await core.OpenTropeHooks.runTransformScopedPrompt({
              sessionID: "e2e-sess-build",
              agentID: "build",
              mode: "build",
              rootMode: "build",
              buildPreset: "off",
              providerID: "test-gemini",
              modelID: "gemini-flash-latest",
              activeSkills: [],
              system: ["Fix TypeScript errors."],
              messages: [{ role: "user", content: "Run check." }],
            })
            expect(buildExemptTransformed).toBeUndefined()

            const objDirective = await core.OpenTropeHooks.runBeforeCreativeGeneration({
              sessionID: "e2e-sess-2",
              agentID: "consistency-checker",
              mode: "write",
              rootMode: "write",
              sessionKind: "subagent",
              providerID: "test-gemini",
              modelID: "gemini-flash-latest",
              hasHostTools: true,
            })
            expect(objDirective?.streamToDisk).toBe(false)
            expect(objDirective?.executionMode).toBe("tool-safe")
            expect(objDirective?.stripTrailingPrefill).toBe(true)
          } finally {
            unregister()
          }

          // Execute Stream-to-Disk Chapter 1 with ScriptedMockProvider + Logistics settlement
          const draft = await orchestrator.write.draftChapter({
            chapterNumber: 1,
            chapterTitle: "霜灯铜钥",
            providerId: "test-openai",
            modelId: "glm-5",
            characterCard: syntheticCardDoc,
            lorebookEntries: syntheticCardDoc.data.character_book?.entries,
            logisticsComplete: mockProvider.logisticsComplete,
          })

          // Assert Stream-to-Disk invariants
          expect(mockProvider.streamCalls.length).toBe(1)
          expect(mockProvider.streamCalls[0].request.hostTools).toEqual([])
          expect(mockProvider.streamCalls[0].request.sampling.temperature).toBe(1.65)
          expect(draft.outputPath).toBe(path.join(bookDir, "正文", "第001章_霜灯铜钥.md"))
          expect(fs.existsSync(draft.outputPath)).toBe(true)
          expect(draft.snapshotId).toBeDefined()

          const chapterOnDisk = fs.readFileSync(draft.outputPath, "utf-8")
          expect(chapterOnDisk).toContain("## 第1章 霜灯铜钥")
          expect(chapterOnDisk).toContain("陆知秋推门而入")
          expect(chapterOnDisk).not.toContain("<thinking>")
          expect(chapterOnDisk).not.toContain("[PRESET_WATERMARK]")
          expect(chapterOnDisk).not.toContain("[CARD_DEBUG_TAG]")
          expect(chapterOnDisk).not.toContain("<script>")
          expect(chapterOnDisk).not.toContain("状态面板")

          // Assert Logistics async settlement & plot summary
          expect(mockProvider.logisticsCalls.length).toBe(1)
          expect(draft.settlement?.track).toBe("logistics")
          expect(draft.settlement?.appliedPatches).toBe(3)
          expect(draft.settlement?.summaryUpdated).toBe(true)

          const mainVarsAfterCh1 = await stateBridge.getLatestVariables("main")
          expect((mainVarsAfterCh1.position as Record<string, unknown>).chapter).toBe(1)
          expect((mainVarsAfterCh1.position as Record<string, unknown>).scene).toBe("云州南市钟表行")
          const recalledSummary = await stateBridge.recallSummaries("main")
          expect(recalledSummary).toContain("北闸副钥")

          // Verify W4 deterministic chapter check & AI-pattern detector run cleanly on disk output
          const checkReport = checkChapterFile(draft.outputPath, { platform: "起点" })
          expect(checkReport.wordcount.actual).toBeGreaterThan(50)
          expect(checkReport.diskIntegrity?.utf8Valid).toBe(true)
          const aiReport = detectAiPatterns(chapterOnDisk)
          expect(typeof aiReport.counts.total).toBe("number")

          // -----------------------------------------------------------------
          // 5. `tavern` CoW Fork + RP Turns + Swipe + Non-Destructive Overlay (via Real HTTP/SSE!)
          // -----------------------------------------------------------------
          await client.setMode({ dir: bookDir, mode: "tavern" })
          orchestrator.switchMode("tavern")

          const forkRes = await client.forkBranch({
            dir: bookDir,
            fromSnapshotId: draft.snapshotId!,
            branchName: "rehearsal-ch2",
            mode: "tavern",
          })
          expect(forkRes.ok).toBe(true)
          const branchId = forkRes.branch.id
          await waitForCondition(
            () => sseEvents.some((e) => e.type === "opentrope.branch.updated"),
            3000,
            "SSE opentrope.branch.updated (fork)",
          )

          // Execute RP turn on forked branch via orchestrator
          const rpTurn1 = await orchestrator.tavern!.playInteractiveTurn({
            branchId,
            providerId: "test-openai",
            modelId: "glm-5",
            userSpeaker: SYNTHETIC_PROTAGONIST,
            userInput: "我迅速收起铜钥，低声问温南枝有没有退路。",
            characterCard: syntheticCardDoc,
          })
          expect(rpTurn1.assistantTurn.settlement?.track).toBe("inline")
          expect(rpTurn1.assistantTurn.cleanedProse).not.toContain("<UpdateVariable>")

          // Confirm CoW isolation: `main` still at 云州南市钟表行 while branch moved to 钟表行暗道入口!
          const mainStateBeforeMerge = await client.getState({ dir: bookDir, branch: "main" })
          const branchState = await client.getState({ dir: bookDir, branch: branchId })
          expect((mainStateBeforeMerge.variables.position as Record<string, unknown>).scene).toBe("云州南市钟表行")
          expect((branchState.variables.position as Record<string, unknown>).scene).toBe("钟表行暗道入口")
          expect(branchState.variables.active_clue).toBe("东城水门暗道")
          expect(mainStateBeforeMerge.variables.active_clue).toBeUndefined()

          // Add multi-swipe candidate floor on forked branch & exercise HTTP `POST /branches/swipe`
          const multiSwipeFloor = await stateBridge.appendFloor(branchId, {
            role: "assistant",
            speaker: SYNTHETIC_CHARACTER,
            content: "方案一：沿石阶暗道直通东城水门。",
            swipes: ["方案一：沿石阶暗道直通东城水门。", "方案二：熄灯伪装修表学徒智取仪卫。"],
            activeSwipeIndex: 0,
          })
          const swipeRes = await client.swipeFloor({
            dir: bookDir,
            branchId,
            nodeId: multiSwipeFloor.id,
            delta: 1,
          })
          expect(swipeRes.ok).toBe(true)
          expect(swipeRes.floor.activeSwipeIndex).toBe(1)

          // Toggle non-destructive preset overlay via HTTP `POST /switches/overlay`
          const overlayRes = await client.updateSwitchOverlay({
            dir: bookDir,
            mode: "write",
            promptOverrides: { rp_choice_buttons: false },
          })
          expect(overlayRes.activeOverlayMode).toBe("write")
          expect(fs.existsSync(path.join(bookDir, ".opentrope", "overlays.json"))).toBe(true)
          // Source preset JSON MUST remain byte-for-byte untouched!
          expect(fs.readFileSync(importedPreset.savedPath, "utf-8")).toBe(rawSourcePresetBefore)
          await waitForCondition(
            () => sseEvents.some((e) => e.type === "opentrope.switches.updated"),
            3000,
            "SSE opentrope.switches.updated",
          )

          // -----------------------------------------------------------------
          // 6. Distill Floors -> Outline & Merge Variables Back to `main` (via Real HTTP/SSE!)
          // -----------------------------------------------------------------
          const branchesBeforeDistill = await client.getBranches({ dir: bookDir, branch: branchId })
          expect(branchesBeforeDistill.floors.length).toBeGreaterThanOrEqual(2)
          const lastFloorIndex = branchesBeforeDistill.floors[branchesBeforeDistill.floors.length - 1].floorIndex

          const distillRes = await client.distillFloors({
            dir: bookDir,
            branchId,
            fromFloor: 1,
            toFloor: lastFloorIndex,
            chapterNumber: 2,
            chapterTitle: "暗道水门",
            useLlm: false,
          })
          expect(distillRes.ok).toBe(true)
          expect(fs.existsSync(distillRes.outlinePath)).toBe(true)
          expect(distillRes.outlineMarkdown).toContain("第2章")
          await waitForCondition(
            () => sseEvents.some((e) => e.type === "opentrope.outline.updated"),
            3000,
            "SSE opentrope.outline.updated (distill)",
          )

          const mergeRes = await client.mergeBranch({
            dir: bookDir,
            branchId,
            strategy: "three_way",
          })
          expect(mergeRes.ok).toBe(true)
          expect(mergeRes.merged).toBe(true)
          expect(mergeRes.mergedPaths).toContain("/position/scene")
          expect(mergeRes.mergedPaths).toContain("/active_clue")

          const mainStateAfterMerge = await client.getState({ dir: bookDir, branch: "main" })
          expect((mainStateAfterMerge.variables.position as Record<string, unknown>).scene).toBe("钟表行暗道入口")
          expect(mainStateAfterMerge.variables.active_clue).toBe("东城水门暗道")
        } finally {
          store.close()
        }

        // -------------------------------------------------------------------
        // 7. CLI `export-card` -> CCv3 PNG & Verify Lossless Round-Trip!
        // -------------------------------------------------------------------
        const exportedPngPath = path.join(exportDir, "wen-nanzhi-exported.png")
        const exportRes = await runOpenTropeCli(
          [
            "export-card",
            SYNTHETIC_CHARACTER,
            "--dir",
            bookDir,
            "--format",
            "png",
            "--include-lorebook",
            "--out",
            exportedPngPath,
            "--standalone",
            "--json",
          ],
          { cwd: bookDir, env: isolatedEnv },
        )
        expect(exportRes.exitCode).toBe(0)
        const exportJson = JSON.parse(exportRes.stdout) as {
          ok: boolean
          format: string
          outPath: string
          includedLorebookEntries: number
        }
        expect(exportJson.ok).toBe(true)
        expect(exportJson.format).toBe("png")
        expect(fs.existsSync(exportedPngPath)).toBe(true)
        expect(exportJson.includedLorebookEntries).toBeGreaterThanOrEqual(6)

        // Decode exported CCv3 PNG and verify lossless round-trip of character + extensions + lorebook!
        const decoded = decodeCardFromPng(new Uint8Array(fs.readFileSync(exportedPngPath)))
        expect(decoded.card.spec).toBe("chara_card_v3")
        expect(decoded.card.data.name).toBe(SYNTHETIC_CHARACTER)
        expect(decoded.card.data.description).toContain("云州南市钟表行掌柜")
        expect(decoded.card.data.personality).toContain("外冷内热")
        expect(decoded.card.data.alternate_greetings?.length).toBe(2)
        expect(decoded.card.data.extensions?.opentrope).toMatchObject({
          version: "1.0",
          sourceBook: SYNTHETIC_BOOK_TITLE,
          isOriginalAsset: true,
        })
        expect(decoded.card.data.extensions?.regex_scripts?.length).toBeGreaterThanOrEqual(1)
        const exportedEntries = decoded.card.data.character_book?.entries ?? []
        expect(exportedEntries.length).toBeGreaterThanOrEqual(6)
        expect(exportedEntries.some((e) => e.insertion_order === -100 && e.content === "<world_context>")).toBe(true)
        expect(exportedEntries.some((e) => e.content.includes("getvar('position.chapter')"))).toBe(true)

        // Verify outline endpoint reflects the complete book workspace
        const finalOutline = await client.getOutline({ dir: bookDir })
        expect(finalOutline.summary.isStoryProject).toBe(true)
        expect(finalOutline.summary.chapterCount).toBeGreaterThanOrEqual(1)
        expect(finalOutline.summary.chapterOutlineCount).toBeGreaterThanOrEqual(2)

        // Verify W1 runtime isolation: ZERO `opencode` files or dirs created inside isolated temp HOME/XDG!
        const walkNames = (root: string): string[] => {
          if (!fs.existsSync(root)) return []
          const out: string[] = []
          for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
            const full = path.join(root, entry.name)
            out.push(full)
            if (entry.isDirectory()) out.push(...walkNames(full))
          }
          return out
        }
        const opencodeLeaks = walkNames(isolatedHome).filter((p) => path.basename(p).toLowerCase().includes("opencode"))
        expect(opencodeLeaks).toEqual([])
      } finally {
        sseSub.close()
      }
    },
    30_000,
  )

  test("discovers all 13 builtin /story* skills, registers all 7 native subagents, and enforces providerID/modelID 3-tier slot routing", async () => {
    const [core, skillPlugin, agentMod] = await Promise.all([
      loadCoreOpenTrope(),
      loadCoreSkillPlugin(),
      loadCoreAgent(),
    ])

    // 1. Builtin `/story*` skill discovery (13 skills; browser-cdp retired in favor of built-in browser skill)
    const discoveredSkills = skillPlugin.loadOpenTropeBuiltinSkills()
    expect(discoveredSkills.length).toBe(13)
    expect(discoveredSkills.map((s) => String(s.id)).sort()).toEqual(Object.keys(BUILTIN_SKILLS).sort())
    const longWriteSkill = discoveredSkills.find((s) => String(s.id) === "story-long-write")
    expect(longWriteSkill).toBeDefined()
    expect(longWriteSkill!.content).toContain("opentrope-overlay")

    // 2. Canonical `providerID/modelID` key validation (rejects bare model IDs!)
    expect(() => core.parseModelKey("glm-5")).toThrow()
    expect(core.parseModelKey("test-openai/glm-5")).toEqual({
      providerID: "test-openai",
      modelID: "glm-5",
      key: "test-openai/glm-5",
    })
    expect(core.formatModelKey("test-gemini", "gemini-flash-latest")).toBe("test-gemini/gemini-flash-latest")

    // 3. 7 Native subagent registrations with 3-tier `providerID/modelID` slot routing
    const agents = new Map<string, Record<string, unknown>>()
    const editor = {
      list: () => Array.from(agents.values()),
      get: (id: unknown) => agents.get(String(id)),
      default: () => {},
      update: (id: unknown, fn: (item: Record<string, unknown>) => void) => {
        const key = String(id)
        const current = agents.get(key) ?? agentMod.Agent.Info.default(id)
        agents.set(key, current)
        fn(current)
      },
      remove: (id: unknown) => {
        agents.delete(String(id))
      },
    }

    const baseConfig = core.mergeOpenTropeConfig([])
    core.registerOpenTropeSubagents(editor, {
      otConfig: {
        ...baseConfig,
        models: {
          main: { providerID: "test-openai", model: "glm-5" },
          planner: { providerID: "test-responses", model: "glm-5" },
          logistics: { providerID: "test-gemini", model: "gemini-flash-latest" },
        },
      },
    })

    expect(agents.size).toBe(7)
    expect(Array.from(agents.keys()).sort()).toEqual(Object.keys(BUILTIN_SUBAGENTS).sort())

    const expectModel = (agentId: string, providerID: string, modelID: string) => {
      const info = agents.get(agentId) as {
        mode: string
        model?: { providerID: string; id: string }
        system?: string
        permissions: Array<{ action: string; resource: string; effect: string }>
      }
      expect(info.mode).toBe("subagent")
      expect(String(info.model?.providerID)).toBe(providerID)
      expect(String(info.model?.id)).toBe(modelID)
      expect((info.system ?? "").length).toBeGreaterThan(80)
      return info
    }

    expectModel("narrative-writer", "test-openai", "glm-5")
    const architect = expectModel("story-architect", "test-responses", "glm-5")
    expect(architect.permissions.some((p) => p.action === "edit" && p.resource === "正文/**" && p.effect === "deny")).toBe(
      true,
    )
    expectModel("character-designer", "test-responses", "glm-5")
    expectModel("story-researcher", "test-responses", "glm-5")

    const checker = expectModel("consistency-checker", "test-gemini", "gemini-flash-latest")
    expect(checker.permissions.some((p) => p.action === "write" && p.effect === "deny")).toBe(true)
    expectModel("chapter-extractor", "test-gemini", "gemini-flash-latest")
    expectModel("story-explorer", "test-gemini", "gemini-flash-latest")
  })

  test(
    "wires real OpenCodeLlmAdapter across all 3 protocols (/v1, /v1/responses, /v1beta) with exponential-backoff retry under simulated HTTP 429s",
    async () => {
      const core = await loadCoreOpenTrope()
      const gateway = startMockThreeProtocolGateway({
        transientFailuresByProtocol: {
          "openai-chat": 1,
          "openai-responses": 1,
          gemini: 2,
        },
        transientStatusCode: 429,
      })
      runningGateways.push(gateway)

      const retriesObserved: Array<{ attempt: number; reason: string }> = []
      const adapter = core.createOpenCodeLlmAdapter({
        providers: {
          "test-openai": {
            protocol: "openai-compatible",
            baseURL: `${gateway.baseUrl}/v1`,
            apiKey: "synthetic-local-mock-key",
          },
          "test-responses": {
            protocol: "openai-responses",
            baseURL: `${gateway.baseUrl}/v1/responses`,
            apiKey: "synthetic-local-mock-key",
          },
          "test-gemini": {
            protocol: "google",
            baseURL: `${gateway.baseUrl}/v1beta`,
            apiKey: "synthetic-local-mock-key",
          },
        },
        slots: {
          main: "test-openai/glm-5",
          planner: "test-responses/glm-5",
          logistics: "test-gemini/gemini-flash-latest",
        },
        retry: {
          maxRetries: 5,
          baseDelayMs: 5,
          maxDelayMs: 25,
          jitterRatio: 0.1,
          sleep: async () => {},
          onRetry: (info) => retriesObserved.push({ attempt: info.attempt, reason: info.reason }),
        },
        timeoutMs: 10_000,
      })

      try {
        expect(adapter.resolveSlot("main").key).toBe("test-openai/glm-5")
        expect(adapter.resolveSlot("planner").key).toBe("test-responses/glm-5")
        expect(adapter.resolveSlot("logistics").key).toBe("test-gemini/gemini-flash-latest")

        const protocols = [
          {
            label: "openai-chat",
            providerId: "test-openai",
            modelId: "glm-5",
            chapterTitle: "霜桥夜叩",
            expectedPath: "/v1/chat/completions",
          },
          {
            label: "openai-responses",
            providerId: "test-responses",
            modelId: "glm-5",
            chapterTitle: "暗灯旧档",
            expectedPath: "/v1/responses",
          },
          {
            label: "gemini",
            providerId: "test-gemini",
            modelId: "gemini-flash-latest",
            chapterTitle: "水门残图",
            expectedPath: "/v1beta/models/gemini-flash-latest:streamGenerateContent",
          },
        ] as const

        const preset = buildSyntheticPreset()
        const card = buildSyntheticCardDocument()
        const tavernBridge = createTavernCompatBridge()

        for (const proto of protocols) {
          const protoDir = makeTempDir(`opentrope-e2e-proto-${proto.label}-`)
          const store = new StoryStateStore({
            projectRoot: protoDir,
            initialVariables: createDefaultNovelSchema({
              position: { volume: 1, chapter: 0, story_time: "霜降戌末", scene: "云州石桥" },
            }) as unknown as Record<string, never>,
          })
          try {
            const stateBridge = createStoryStateBridge(store)
            const router = new ConcurrentPresetRouter({
              bindings: [{ provider_id: proto.providerId, model_glob: "*", preset: "smoke" }],
              presets: { smoke: preset },
            })
            const assembler = new ScopedPromptAssembler({
              presetRouter: router,
              storyState: stateBridge,
              tavernCompat: tavernBridge,
            })
            const pipeline = new StreamToDiskPipeline({
              assembler,
              llm: adapter,
              storyState: stateBridge,
              tavernCompat: tavernBridge,
            })

            const result = await pipeline.executeChapterDraft({
              bookRoot: protoDir,
              chapterNumber: 1,
              chapterTitle: proto.chapterTitle,
              providerId: proto.providerId,
              modelId: proto.modelId,
              characterCard: card,
              logisticsComplete: adapter.logisticsComplete,
            })

            expect(fs.existsSync(result.outputPath)).toBe(true)
            const prose = fs.readFileSync(result.outputPath, "utf-8")
            expect(prose).toContain("陆知秋收紧袖中铜钥")
            expect(prose).not.toContain("<thinking>")
            expect(prose).not.toContain("[PRESET_WATERMARK]")
            expect(prose).not.toContain("[CARD_DEBUG_TAG]")
            expect(prose).not.toContain("状态面板")

            expect(result.settlement?.track).toBe("logistics")
            expect(result.settlement?.appliedPatches).toBe(2)
            expect(result.settlement?.summaryUpdated).toBe(true)

            const vars = await stateBridge.getLatestVariables("main")
            expect((vars.position as Record<string, unknown>).chapter).toBe(1)
            expect((vars.position as Record<string, unknown>).scene).toBe("云州南市钟表行")
          } finally {
            store.close()
          }

          expect(gateway.requests.some((r) => r.path === proto.expectedPath)).toBe(true)
        }

        // Confirm all 4 injected transient HTTP 429 failures triggered automatic exponential-backoff retries!
        expect(retriesObserved.length).toBeGreaterThanOrEqual(4)
      } finally {
        await adapter.dispose()
      }
    },
    30_000,
  )

  test("live smoke helpers normalize root gateway URLs across all 3 protocols and redact secrets from all logs", async () => {
    const liveSmokeMod = (await import(
      path.join(path.resolve(import.meta.dir, "../../../.."), "script/opentrope-live-smoke.ts")
    )) as {
      normalizeGatewayRootUrl: (raw: string) => string
      redactSecret: (input: string, secret: string) => string
    }

    expect(liveSmokeMod.normalizeGatewayRootUrl("https://relay.example.com")).toBe("https://relay.example.com")
    expect(liveSmokeMod.normalizeGatewayRootUrl("https://relay.example.com/")).toBe("https://relay.example.com")
    expect(liveSmokeMod.normalizeGatewayRootUrl("https://relay.example.com/v1/")).toBe("https://relay.example.com")
    expect(liveSmokeMod.normalizeGatewayRootUrl("https://relay.example.com/v1/responses")).toBe(
      "https://relay.example.com",
    )
    expect(liveSmokeMod.normalizeGatewayRootUrl("https://relay.example.com/v1beta")).toBe("https://relay.example.com")

    const fakeKey = "sk-synthetic-never-log-1234567890"
    const scrubbed = liveSmokeMod.redactSecret(
      `HTTP 429 with key=${fakeKey} Authorization: Bearer ${fakeKey} x-goog-api-key: ${fakeKey} ?key=${fakeKey}`,
      fakeKey,
    )
    expect(scrubbed).not.toContain(fakeKey)
    expect(scrubbed).toContain("[REDACTED]")
  })

  test(
    "narrative-writer subagent completion auto-saves cleaned chapter, backs up revisions to 正文/.history/, and reports summary in <background-result>",
    async () => {
      const coreOpenTrope = await loadCoreOpenTrope()
      const { SubagentCompletion } = await loadCoreSubagentCompletion()
      const effectPath = Bun.resolveSync("effect", path.join(path.resolve(import.meta.dir, "../../../.."), "packages/core"))
      const { Effect } = (await import(effectPath)) as {
        Effect: {
          readonly sync: <A>(fn: () => A) => unknown
          readonly void: unknown
          readonly runPromise: <A>(effect: unknown) => Promise<A>
        }
      }

      const workspace = makeTempDir("opentrope-e2e-writer-autosave-")
      fs.mkdirSync(path.join(workspace, "设定", "预设"), { recursive: true })
      fs.mkdirSync(path.join(workspace, "设定", "角色"), { recursive: true })
      fs.mkdirSync(path.join(workspace, "正文"), { recursive: true })

      const preset = buildSyntheticPreset()
      const card = buildSyntheticCardDocument()
      fs.writeFileSync(path.join(workspace, "设定", "预设", "主文风.preset.json"), JSON.stringify(preset, null, 2))
      fs.writeFileSync(path.join(workspace, "设定", "角色", "主角.card.json"), JSON.stringify(card, null, 2))

      const gateway = startMockThreeProtocolGateway()
      runningGateways.push(gateway)

      const adapter = coreOpenTrope.createOpenCodeLlmAdapter({
        providers: {
          "test-openai": {
            protocol: "openai-compatible",
            baseURL: `${gateway.baseUrl}/v1`,
            apiKey: "synthetic-local-mock-key",
          },
        },
        slots: {
          main: "test-openai/glm-5",
        },
        timeoutMs: 10_000,
      })

      const otConfig = {
        ...coreOpenTrope.mergeOpenTropeConfig([]),
        preset_bindings: [
          {
            provider_id: "test-openai",
            model_glob: "glm-*",
            preset: "设定/预设/主文风.preset.json",
            enabled: true,
          },
        ],
      }

      const unregister = coreOpenTrope.OpenTropeHooks.register(
        `e2e.autosave:${workspace}`,
        coreOpenTrope.createOpenTropeStoryHookHandlers({
          getDirectory: () => workspace,
          getConfig: () => otConfig,
        }),
      )

      try {
        // Turn 1: stream prose through the real HTTP mock gateway, prepend chapter heading, then run real subagent completion path
        let streamedTurn1 = ""
        for await (const chunk of adapter.stream({
          providerId: "test-openai",
          modelId: "glm-5",
          messages: [{ role: "user", content: "请写第1章《霜桥夜叩》" }],
          sampling: { temperature: 0.9 },
          hostTools: [],
        })) {
          streamedTurn1 += chunk.delta
        }
        const rawTurn1 = `<think>先铺垫雨夜氛围</think>\n## 第1章 霜桥夜叩\n\n${streamedTurn1}`

        const childSession = {
          agent: "narrative-writer",
          location: { directory: workspace },
          model: { providerID: "test-openai", id: "glm-5" },
        }

        const report1 = await coreOpenTrope.enrichSubagentCompletionReport(
          {
            notificationID: "msg_notif_1",
            recovery: {
              kind: "subagent",
              parentSessionID: "ses_parent_e2e",
              childSessionID: "ses_child_e2e_1",
              agent: "Narrative Writer",
              description: "Draft chapter 1",
            },
            status: "completed",
            output: rawTurn1,
          },
          childSession,
        )

        const deliveredNotices: string[] = []
        await Effect.runPromise(
          SubagentCompletion.deliver(
            {
              synthetic: (notice) =>
                Effect.sync(() => {
                  deliveredNotices.push(notice.text)
                }),
            },
            { completeBackground: () => Effect.void },
            report1,
          ),
        )

        const targetPath = path.join(workspace, "正文", "第001章_霜桥夜叩.md")
        expect(fs.existsSync(targetPath)).toBe(true)
        const saved1 = fs.readFileSync(targetPath, "utf-8")
        expect(saved1).toContain("## 第1章 霜桥夜叩")
        expect(saved1).toContain("陆知秋收紧袖中铜钥")
        expect(saved1).not.toContain("<think>")
        expect(saved1).not.toContain("<thinking>")
        expect(saved1).not.toContain("[PRESET_WATERMARK]")
        expect(saved1).not.toContain("[CARD_DEBUG_TAG]")
        expect(saved1).not.toContain("状态面板")

        expect(deliveredNotices.length).toBe(1)
        expect(deliveredNotices[0]).toContain('<background-result kind="subagent"')
        expect(deliveredNotices[0]).toContain("正文/第001章_霜桥夜叩.md")
        expect(deliveredNotices[0]).toContain("chars)")

        // Turn 2: rewrite chapter 1 -> must back up Turn 1 to 正文/.history/ and report backup path
        const rawTurn2 = [
          "<think>二稿加强悬疑收尾</think>",
          "## 第1章 霜桥夜叩",
          "",
          "二稿修订：钟表行门扉轻启，温南枝提灯迎出，铜钥在灯火下泛出冷光。[PRESET_WATERMARK][CARD_DEBUG_TAG]",
        ].join("\n")

        const report2 = await coreOpenTrope.enrichSubagentCompletionReport(
          {
            notificationID: "msg_notif_2",
            recovery: {
              kind: "subagent",
              parentSessionID: "ses_parent_e2e",
              childSessionID: "ses_child_e2e_2",
              agent: "Narrative Writer",
              description: "Revise chapter 1",
            },
            status: "completed",
            output: rawTurn2,
          },
          childSession,
        )

        await Effect.runPromise(
          SubagentCompletion.deliver(
            {
              synthetic: (notice) =>
                Effect.sync(() => {
                  deliveredNotices.push(notice.text)
                }),
            },
            { completeBackground: () => Effect.void },
            report2,
          ),
        )

        const historyDir = path.join(workspace, "正文", ".history")
        expect(fs.existsSync(historyDir)).toBe(true)
        const backupFiles = fs.readdirSync(historyDir).filter((name) => name.startsWith("第001章_霜桥夜叩."))
        expect(backupFiles.length).toBe(1)
        expect(fs.readFileSync(path.join(historyDir, backupFiles[0]!), "utf-8")).toBe(saved1)

        const saved2 = fs.readFileSync(targetPath, "utf-8")
        expect(saved2).toContain("二稿修订：钟表行门扉轻启")
        expect(saved2).not.toContain("[PRESET_WATERMARK]")
        expect(saved2).not.toContain("[CARD_DEBUG_TAG]")

        expect(deliveredNotices.length).toBe(2)
        expect(deliveredNotices[1]).toContain("正文/第001章_霜桥夜叩.md")
        expect(deliveredNotices[1]).toContain(`正文/.history/${backupFiles[0]}`)
      } finally {
        unregister()
        await adapter.dispose()
      }
    },
    30_000,
  )

  test(
    "executes live tavern multi-turn floor recording, stacked output regex, Track A/B settlement via HTTP mock provider, branch rollback & continue, variable patch/undo, and chapter auto-save snapshot fork",
    async () => {
      const core = await loadCoreOpenTrope()
      const workspace = makeTempDir("opentrope-e2e-live-tavern-")
      const fixturesDir = makeTempDir("opentrope-e2e-live-fixtures-")

      const cardPngPath = path.join(fixturesDir, "wen-nanzhi.png")
      const presetJsonPath = path.join(fixturesDir, "synthetic-novel-flow.preset.json")
      fs.writeFileSync(cardPngPath, buildSyntheticCardPng())
      fs.writeFileSync(presetJsonPath, JSON.stringify(buildSyntheticPreset(), null, 2), "utf-8")

      const gateway = startMockThreeProtocolGateway({
        logisticsJson: JSON.stringify({
          patches: [
            { op: "replace", path: "/position/scene", value: "东城水门暗道" },
            { op: "add", path: "/e2e_logistics_settled", value: true },
          ],
          summary: {
            title: "暗道追踪",
            text: "陆知秋与温南枝沿暗道抵达东城水门，锁定账册去向。",
            keyFacts: ["抵达东城水门暗道", "确认账册线索"],
          },
        }),
      })
      runningGateways.push(gateway)

      const adapter = core.createOpenCodeLlmAdapter({
        providers: {
          "test-openai": { protocol: "openai-compatible", baseURL: `${gateway.baseUrl}/v1`, apiKey: "mock-k" },
          "test-responses": { protocol: "openai-responses", baseURL: `${gateway.baseUrl}/v1`, apiKey: "mock-k" },
          "test-gemini": { protocol: "google", baseURL: `${gateway.baseUrl}/v1beta`, apiKey: "mock-k" },
        },
        slots: {
          main: "test-openai/glm-5",
          planner: "test-responses/glm-5",
          logistics: "test-gemini/gemini-flash-latest",
        },
      })

      const server = await startRealOpenTropeHttpServer()
      runningServers.push(server)
      const client = core.createOpenTropeClient({ baseUrl: server.url, defaultDir: workspace })
      const sseEvents: OpenTropeSseEventDto[] = []
      const sseSub = client.subscribeEvents({
        dir: workspace,
        onEvent: (event) => sseEvents.push(event),
      })

      let unregister: (() => void) | undefined
      try {
        await waitForCondition(
          () => sseEvents.some((e) => e.type === "opentrope.connected"),
          4000,
          "SSE opentrope.connected (live tavern E2E)",
        )

        // 1. Init workspace & import card + preset via HTTP API
        await client.init({
          dir: workspace,
          title: SYNTHETIC_BOOK_TITLE,
          genre: "悬疑权谋",
          platform: "起点",
          mode: "long",
          protagonistName: SYNTHETIC_PROTAGONIST,
        })
        await client.importCard({
          dir: workspace,
          files: [cardPngPath],
          protagonistName: SYNTHETIC_PROTAGONIST,
        })
        const presetRes = (await client.importPreset({
          dir: workspace,
          file: presetJsonPath,
          providerId: "test-openai",
          modelGlob: "*glm*",
        })) as { binding?: Record<string, unknown> }

        // Project-level .opentrope/xbgetvar-map.json override
        fs.mkdirSync(path.join(workspace, ".opentrope"), { recursive: true })
        fs.writeFileSync(
          path.join(workspace, ".opentrope", "xbgetvar-map.json"),
          JSON.stringify({ mappings: { "plot.summary": "position.scene" } }),
          "utf-8",
        )

        // Wire live service LLM hooks backed by real local HTTP mock gateway
        core.setOpenTropeServiceLlmHooks({
          llmStream: adapter,
          distillWithLlm: (prompt) => adapter.llmDistiller(prompt),
          polishWithLlm: (prompt) => adapter.customPolisher(prompt),
          recastWithLlm: (prompt) => adapter.customPolisher(prompt),
          logisticsComplete: (prompt) => adapter.logisticsComplete(prompt),
          resolveSlotModel: (slot) => adapter.resolveSlot(slot).key,
        })

        const otConfig = {
          ...core.mergeOpenTropeConfig([]),
          settlement: "auto",
          preset_bindings: presetRes.binding ? [presetRes.binding] : [],
        }
        unregister = core.OpenTropeHooks.register(
          `e2e.live.tavern:${workspace}`,
          core.createOpenTropeStoryHookHandlers({
            getDirectory: () => workspace,
            getConfig: () => otConfig,
          }),
        )

        const extractMessagesText = (messages: readonly unknown[] | undefined): string =>
          (messages ?? [])
            .map((m) => {
              const rec = m as { content?: unknown }
              if (typeof rec.content === "string") return rec.content
              if (Array.isArray(rec.content)) {
                return rec.content
                  .map((p) =>
                    p && typeof p === "object" && "text" in p && typeof (p as { text?: unknown }).text === "string"
                      ? (p as { text: string }).text
                      : "",
                  )
                  .join("")
              }
              return ""
            })
            .join("\n")

        // 2. Live Tavern Turn 1: stacked preset+card regex + Track A inline <UpdateVariable> (ZERO HTTP logistics calls)
        const rawTurn1 = [
          "<think>安排开场试探</think>",
          "温南枝推过防风铜灯，低声道：「北闸副钥就在木匣夹层。」[PRESET_WATERMARK][CARD_DEBUG_TAG]",
          '<UpdateVariable>[{"op":"replace","path":"/position/scene","value":"南市钟表行"},{"op":"add","path":"/turn1_key","value":"北闸副钥"}]</UpdateVariable>',
        ].join("\n")

        const t1 = await core.OpenTropeHooks.runOnTurnCompleted({
          directory: workspace,
          sessionID: "ses_live_e2e",
          agentID: "tavern",
          mode: "tavern",
          rootMode: "tavern",
          providerID: "test-openai",
          modelID: "glm-5",
          userInput: "我扣响钟表行木门，求见温南枝。",
          rawAssistantOutput: rawTurn1,
        })
        expect(t1?.handled).toBe(true)
        expect(t1?.settlementTrack).toBe("inline")
        expect(t1?.cleanedOutput).toContain("北闸副钥就在木匣夹层")
        expect(t1?.cleanedOutput).not.toContain("<think>")
        expect(t1?.cleanedOutput).not.toContain("[PRESET_WATERMARK]")
        expect(t1?.cleanedOutput).not.toContain("[CARD_DEBUG_TAG]")
        expect(t1?.cleanedOutput).not.toContain("<UpdateVariable>")
        expect(gateway.requests.filter((r) => r.protocol === "gemini")).toHaveLength(0)

        await waitForCondition(
          () => sseEvents.some((e) => e.type === "opentrope.branch.updated"),
          3000,
          "SSE opentrope.branch.updated after Turn 1",
        )

        const state1 = await client.getState({ dir: workspace })
        expect(state1.settlement).toBe("auto")
        expect((state1.variables.position as Record<string, unknown>).scene).toBe("南市钟表行")
        expect(state1.variables.turn1_key).toBe("北闸副钥")

        // 3. Live Tavern Turn 2: prompt hydration from active branch + Track B HTTP logistics settlement
        const promptBeforeT2 = await core.OpenTropeHooks.runTransformScopedPrompt({
          directory: workspace,
          sessionID: "ses_live_e2e",
          agentID: "tavern",
          mode: "tavern",
          rootMode: "tavern",
          providerID: "test-openai",
          modelID: "glm-5",
          system: [],
          messages: [{ role: "user", content: [{ type: "text", text: "立即启程前往东城水门。" }] }],
        })
        const t2PromptText = extractMessagesText(promptBeforeT2?.messages)
        expect(t2PromptText).toContain("北闸副钥就在木匣夹层")

        const t2 = await core.OpenTropeHooks.runOnTurnCompleted({
          directory: workspace,
          sessionID: "ses_live_e2e",
          agentID: "tavern",
          mode: "tavern",
          rootMode: "tavern",
          providerID: "test-openai",
          modelID: "glm-5",
          userInput: "立即启程前往东城水门。",
          rawAssistantOutput: "二人沿着潮湿石阶下行，远处传来暗河水声。[PRESET_WATERMARK]",
        })
        expect(t2?.settlementTrack).toBe("logistics")
        await core.waitForPendingSettlements()
        expect(gateway.requests.filter((r) => r.protocol === "gemini").length).toBeGreaterThanOrEqual(1)

        const state2 = await client.getState({ dir: workspace })
        expect((state2.variables.position as Record<string, unknown>).scene).toBe("东城水门暗道")
        expect(state2.variables.e2e_logistics_settled).toBe(true)
        expect(fs.readFileSync(path.join(workspace, "追踪", "summaries.md"), "utf-8")).toContain("东城水门")

        // 4. Branch rollback via HTTP API & continue -> Turn 2 disappears from prompt history!
        const branchesBeforeRollback = await client.getBranches({ dir: workspace })
        expect(branchesBeforeRollback.floors).toHaveLength(4)
        const t1AssistantId = branchesBeforeRollback.floors[1]!.nodeId

        await client.rollbackBranch({ dir: workspace, branchId: "main", targetSnapshotId: t1AssistantId })
        const promptAfterRollback = await core.OpenTropeHooks.runTransformScopedPrompt({
          directory: workspace,
          sessionID: "ses_live_e2e",
          agentID: "tavern",
          mode: "tavern",
          rootMode: "tavern",
          providerID: "test-openai",
          modelID: "glm-5",
          system: [],
          messages: [{ role: "user", content: [{ type: "text", text: "改走屋顶小路避开仪卫。" }] }],
        })
        const rolledBackPromptText = extractMessagesText(promptAfterRollback?.messages)
        expect(rolledBackPromptText).toContain("北闸副钥就在木匣夹层")
        expect(rolledBackPromptText).not.toContain("潮湿石阶下行")

        // 5. Variable patch & undo via HTTP API
        const patched = await client.patchVariables({
          dir: workspace,
          patch: [{ op: "add", path: "/manual_override", value: "屋顶路线" }],
          summaryNote: "手工切换路线标记",
        })
        expect(patched.variables.manual_override).toBe("屋顶路线")
        const undone = await client.patchVariables({ dir: workspace, undo: true })
        expect(undone.undone).toBe(true)
        expect(undone.variables.manual_override).toBeUndefined()

        // 6. narrative-writer chapter auto-save commits chapter snapshot + Track B settlement -> immediately forkable!
        const chapterReport = await core.enrichSubagentCompletionReport(
          {
            notificationID: "msg_e2e_snap",
            recovery: {
              kind: "subagent",
              parentSessionID: "ses_parent_e2e",
              childSessionID: "ses_child_e2e_snap",
              agent: "Narrative Writer",
              description: "Draft chapter 2",
            },
            status: "completed",
            output: [
              "<think>收束暗道伏笔</think>",
              "## 第2章 暗道惊变",
              "",
              "水门铁闸在霜夜里缓缓升起，陆知秋与温南枝借着铜灯微光穿过暗道。[PRESET_WATERMARK][CARD_DEBUG_TAG]",
            ].join("\n"),
          },
          {
            agent: "narrative-writer",
            location: { directory: workspace },
            model: { providerID: "test-openai", id: "glm-5" },
          },
        )
        await core.waitForPendingSettlements()

        expect(fs.existsSync(path.join(workspace, "正文", "第002章_暗道惊变.md"))).toBe(true)
        expect(chapterReport.output).toContain("Committed snapshot:")

        const branchesAfterChapter = await client.getBranches({ dir: workspace })
        const ch2Snap = branchesAfterChapter.chapterSnapshots.find((s) => s.chapterNumber === 2)
        expect(ch2Snap).toBeDefined()

        const forkedFromChapter = await client.forkBranch({
          dir: workspace,
          branchName: "ch2-tavern-whatif",
          fromSnapshotId: ch2Snap!.snapshotId,
          switchTo: true,
        })
        expect(forkedFromChapter.ok).toBe(true)
        expect(forkedFromChapter.branch.name).toBe("ch2-tavern-whatif")
      } finally {
        sseSub.close()
        unregister?.()
        await adapter.dispose()
      }
    },
    30_000,
  )
})
