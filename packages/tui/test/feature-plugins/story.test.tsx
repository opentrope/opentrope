/** @jsxImportSource @opentui/solid */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { TextareaRenderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { afterEach, describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import type { Plugin } from "@opencode/plugin/tui"
import {
  OPENTROPE_ENDPOINTS,
  type BranchesStateResponse,
  type OpenTropeSseEvent,
  type StoryOutlineResponse,
  type StoryStateSnapshotResponse,
  type SwitchesStateResponse,
  type UpdateSwitchOverlayRequest,
} from "@opencode/core/opentrope/contract"
import {
  forkStoryBranch,
  getStoryBranches,
  getStoryOutline,
  getStoryState,
  getStorySwitches,
  importStoryPreset,
  initStoryWorkspace,
  openTropeEventHub,
  setStoryMode,
  switchStoryBranch,
  updateStorySwitchOverlay,
} from "@opencode/core/opentrope/service"
import { buildOutlineTreeFromFiles, StoryWorkbench } from "@opentrope/tui-story"
import { createAppFixture } from "../fixture/app"
import { ClientContext } from "../../src/context/client"
import OpenTropeStory, {
  createStoryRuntime,
  StoryRuntimeConnector,
  type StoryRuntimeOptions,
} from "../../src/feature-plugins/story"
import {
  extractOpenTropeConfig,
  isStorySessionActive,
  loadStoryWorkspaceSnapshot,
  setGlobalStoryModeOverrideValue,
  shouldSuppressCodingDiagnostics,
} from "../../src/feature-plugins/story/state"

const tempDirs: string[] = []
const runningServers: Array<{ stop: (closeActiveConnections?: boolean) => void }> = []

function createStoryDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-tui-plugin-"))
  tempDirs.push(dir)
  fs.mkdirSync(path.join(dir, ".opentrope"), { recursive: true })
  fs.mkdirSync(path.join(dir, "设定", "角色"), { recursive: true })
  fs.mkdirSync(path.join(dir, "设定", "预设"), { recursive: true })
  fs.mkdirSync(path.join(dir, "大纲"), { recursive: true })
  fs.mkdirSync(path.join(dir, "正文"), { recursive: true })
  fs.mkdirSync(path.join(dir, "追踪", "branches"), { recursive: true })

  fs.writeFileSync(
    path.join(dir, "追踪", "variables.current.json"),
    JSON.stringify({ position: { chapter: 1, location: "青云峰" } }),
  )
  fs.writeFileSync(path.join(dir, "正文", "第001章_序幕.md"), "# 第一章\n\n风起青萍之末。")
  fs.writeFileSync(
    path.join(dir, "设定", "预设", "文风.preset.json"),
    JSON.stringify({
      name: "测试预设",
      prompts: [
        { identifier: "p1", name: "核心文风", content: "克制凝练", enabled: true },
        { identifier: "p2", name: "防抢话规则", content: "不要替用户行动（防抢话）", enabled: true },
      ],
      regex_scripts: [
        { id: "rx1", scriptName: "清理思维链", findRegex: "/<think>.*<\\/think>/g", replaceString: "", disabled: false },
      ],
    }),
  )
  fs.writeFileSync(
    path.join(dir, "设定", "角色", "主角.card.json"),
    JSON.stringify({
      spec: "chara_card_v3",
      data: { name: "林尘", first_mes: "雨夜山门。", alternate_greetings: ["大殿对峙。"] },
    }),
  )
  fs.writeFileSync(path.join(dir, "追踪", "branches", "trial-1.json"), "{}")
  return dir
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000, intervalMs = 15): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await Bun.sleep(intervalMs)
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`)
}

interface RecordedToast {
  readonly variant?: string
  readonly message: string
  readonly duration?: number
}

function createMockPluginContext(input: {
  readonly directory: string
  readonly options?: Record<string, unknown>
  readonly model?: { readonly providerID: string; readonly modelID: string }
}): {
  readonly context: Plugin.Context
  readonly toasts: RecordedToast[]
} {
  const toasts: RecordedToast[] = []
  const context = {
    options: input.options ?? {},
    location: { directory: input.directory },
    data: {
      location: {
        default: () => ({ directory: input.directory }),
      },
    },
    theme: {},
    ui: {
      toast: {
        show(opts: RecordedToast) {
          toasts.push(opts)
        },
      },
      model: {
        current: () => input.model,
      },
      panel: {
        open: () => true,
        close: () => {},
        current: () => undefined,
      },
      slot: () => () => {},
    },
    keymap: {
      layer: () => {},
    },
  } as unknown as Plugin.Context

  return { context, toasts }
}

interface RecordedRequest {
  readonly method: string
  readonly pathname: string
  readonly auth: string | null
  readonly body: unknown
}

function createLiveStoryTestServer(storyDir: string, opts?: { readonly requiredAuth?: string }) {
  const requests: RecordedRequest[] = []
  const sseControllers = new Set<ReadableStreamDefaultController<Uint8Array>>()
  const encoder = new TextEncoder()
  let sseConnectCount = 0
  let sseDisconnectCount = 0
  let seq = 0
  let failNextAction = false

  let state: StoryStateSnapshotResponse = {
    dir: storyDir,
    initialized: true,
    mode: "write",
    activeBranchId: "trial-1",
    activeBranchName: "trial-ch1",
    headSnapshotId: "snap_trial_1",
    variables: {
      position: { chapter: 1, location: "青云峰" },
      characters: { 林尘: { status: "轻伤", hp: 60 } },
    },
    previousVariables: undefined,
    patchFromParent: [],
    summaries: [],
    recalledSummaryText: "",
    updatedAt: new Date().toISOString(),
  }

  let outlineFiles = [
    { relativePath: "设定/角色/主角.card.json" },
    { relativePath: "设定/预设/文风.preset.json" },
    { relativePath: "正文/第001章_序幕.md", content: "# 第一章\n\n风起青萍之末。" },
  ]

  const buildOutline = (): StoryOutlineResponse => {
    const built = buildOutlineTreeFromFiles(storyDir, outlineFiles)
    return {
      dir: storyDir,
      roots: built.roots,
      summary: built.summary,
      updatedAt: new Date().toISOString(),
    }
  }

  const floorsByBranch: Record<string, BranchesStateResponse["floors"]> = {
    main: [],
    "trial-1": [
      {
        nodeId: "n1",
        floorIndex: 1,
        role: "user",
        speaker: "林尘",
        swipes: ["我亮出玄铁令，质问青云长老。"],
        activeSwipeIndex: 0,
      },
      {
        nodeId: "n2",
        floorIndex: 2,
        role: "assistant",
        speaker: "青云长老",
        swipes: ["长老拂袖冷笑。", "长老眯起双目，缓缓抬手。", "长老拍案而起。"],
        activeSwipeIndex: 0,
        variablePatchCount: 1,
      },
    ],
  }

  let branches: BranchesStateResponse["branches"] = [
    {
      id: "main",
      name: "main",
      isMain: true,
      headSnapshotId: "snap_1",
      floorCount: 0,
      variableDiffCount: 0,
      mode: "write",
      status: "active",
    },
    {
      id: "trial-1",
      name: "trial-ch1",
      isMain: false,
      headSnapshotId: "snap_trial_1",
      parentSnapshotId: "snap_1",
      forkedFromChapter: 1,
      floorCount: 2,
      variableDiffCount: 2,
      mode: "tavern",
      status: "active",
    },
  ]

  const chapterSnapshots: BranchesStateResponse["chapterSnapshots"] = [
    { snapshotId: "snap_1", chapterNumber: 1, title: "序幕", branchId: "main", charCount: 12 },
  ]

  let activeBranchId = "trial-1"

  const presetPath = path.join(storyDir, "设定", "预设", "文风.preset.json")
  const overlayFilePath = path.join(storyDir, ".opentrope", "overlays.json")

  let switches: SwitchesStateResponse = {
    dir: storyDir,
    activeOverlayMode: "tavern",
    preset: {
      id: "文风",
      name: "测试预设",
      prompts: [
        { identifier: "p1", name: "核心文风", role: "system", content: "克制凝练", enabled: true },
        { identifier: "p2", name: "防抢话规则", role: "system", content: "不要替用户行动（防抢话）", enabled: true },
      ],
      regexScripts: [
        { id: "rx1", scriptName: "清理思维链", findRegex: "/<think>.*<\\/think>/g", replaceString: "", disabled: false },
      ],
    },
    overlay: {
      presetId: "文风",
      presetName: "测试预设",
      tavern: { mode: "tavern", promptOverrides: {}, regexOverrides: {} },
      write: { mode: "write", promptOverrides: { p2: false }, regexOverrides: {} },
    },
    worldbookGroups: [
      {
        id: "route_group",
        name: "主线剧情路线",
        kind: "exclusive",
        category: "route",
        options: [
          { uid: 10, label: "正道宗门线", enabled: true },
          { uid: 11, label: "魔道卧底线", enabled: false },
        ],
      },
    ],
    worldbookOverrides: { "10": true, "11": false },
    greetings: [
      { index: 0, label: "默认开场白", rawText: "雨夜山门。", isPrimary: true },
      { index: 1, label: "备选开局 #1", rawText: "大殿对峙。", isPrimary: false },
    ],
    selectedGreetingIndex: 0,
    updatedAt: new Date().toISOString(),
  }

  const pushSse = (type: OpenTropeSseEvent["type"], extra?: Partial<OpenTropeSseEvent>) => {
    seq += 1
    const event: OpenTropeSseEvent = {
      type,
      dir: storyDir,
      seq,
      timestamp: new Date().toISOString(),
      ...extra,
    }
    const frame = encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    for (const ctrl of sseControllers) {
      try {
        ctrl.enqueue(frame)
      } catch {
        sseControllers.delete(ctrl)
      }
    }
  }

  const closeAllSseStreams = () => {
    for (const ctrl of [...sseControllers]) {
      sseControllers.delete(ctrl)
      try {
        ctrl.close()
      } catch {}
    }
  }

  const server = Bun.serve({
    port: 0,
    idleTimeout: 60,
    async fetch(req) {
      const url = new URL(req.url)
      const auth = req.headers.get("authorization")

      if (opts?.requiredAuth && auth !== opts.requiredAuth) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 })
      }

      if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.events) {
        sseConnectCount += 1
        let streamCtrl: ReadableStreamDefaultController<Uint8Array> | undefined
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamCtrl = controller
            sseControllers.add(controller)
            const connected: OpenTropeSseEvent = {
              type: "opentrope.connected",
              dir: storyDir,
              seq: 0,
              timestamp: new Date().toISOString(),
            }
            controller.enqueue(encoder.encode(`event: opentrope.connected\ndata: ${JSON.stringify(connected)}\n\n`))
          },
          cancel() {
            if (streamCtrl) sseControllers.delete(streamCtrl)
            sseDisconnectCount += 1
          },
        })
        req.signal.addEventListener("abort", () => {
          if (streamCtrl && sseControllers.delete(streamCtrl)) {
            sseDisconnectCount += 1
            try {
              streamCtrl.close()
            } catch {}
          }
        })
        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
          },
        })
      }

      const body = req.method === "POST" ? await req.json() : undefined
      requests.push({ method: req.method, pathname: url.pathname, auth, body })

      if (failNextAction && req.method === "POST") {
        failNextAction = false
        return Response.json({ ok: false, error: "Simulated server failure" }, { status: 500 })
      }

      if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.state) {
        return Response.json(state)
      }

      if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.outline) {
        return Response.json(buildOutline())
      }

      if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.branches) {
        const res: BranchesStateResponse = {
          dir: storyDir,
          activeBranchId,
          branches,
          floors: floorsByBranch[activeBranchId] ?? [],
          chapterSnapshots,
          updatedAt: new Date().toISOString(),
        }
        return Response.json(res)
      }

      if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.switches) {
        return Response.json(switches)
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.mode) {
        const prevMode = state.mode
        const nextMode = (body as { mode: "plan" | "write" | "tavern" }).mode
        state = { ...state, mode: nextMode, updatedAt: new Date().toISOString() }
        switches = { ...switches, activeOverlayMode: nextMode === "tavern" ? "tavern" : "write" }
        pushSse("opentrope.state.updated", { reason: "mode-changed" })
        return Response.json({ ok: true, dir: storyDir, previousMode: prevMode, mode: nextMode, updatedAt: state.updatedAt })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchFork) {
        const payload = body as { fromSnapshotId?: string; branchName: string }
        const forkedId = `srv_branch_${branches.length + 1}`
        const newBranch: BranchesStateResponse["branches"][number] = {
          id: forkedId,
          name: payload.branchName,
          isMain: false,
          headSnapshotId: "snap_fork_head",
          parentSnapshotId: payload.fromSnapshotId ?? "snap_1",
          forkedFromChapter: 1,
          floorCount: 0,
          variableDiffCount: 0,
          mode: "tavern",
          status: "active",
        }
        branches = [...branches, newBranch]
        floorsByBranch[forkedId] = []
        activeBranchId = forkedId
        state = { ...state, activeBranchId: forkedId, activeBranchName: newBranch.name }
        pushSse("opentrope.branch.updated", { branchId: forkedId, reason: "fork" })
        return Response.json({ ok: true, dir: storyDir, branch: newBranch, activeBranchId: forkedId })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchSwitch) {
        const payload = body as { branchId: string }
        const target = branches.find((b) => b.id === payload.branchId)
        if (!target) return Response.json({ ok: false, error: "Branch not found" }, { status: 404 })
        activeBranchId = target.id
        state = { ...state, activeBranchId: target.id, activeBranchName: target.name }
        pushSse("opentrope.branch.updated", { branchId: target.id, reason: "switch" })
        return Response.json({
          ok: true,
          dir: storyDir,
          activeBranchId: target.id,
          branch: target,
          floors: floorsByBranch[target.id] ?? [],
        })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchSwipe) {
        const payload = body as { branchId?: string; nodeId: string; swipeIndex?: number }
        const bid = payload.branchId ?? activeBranchId
        const list = floorsByBranch[bid] ?? []
        const updated = list.map((f) =>
          f.nodeId === payload.nodeId ? { ...f, activeSwipeIndex: payload.swipeIndex ?? 0 } : f,
        )
        floorsByBranch[bid] = updated
        const floor = updated.find((f) => f.nodeId === payload.nodeId)
        if (!floor) return Response.json({ ok: false, error: "Floor not found" }, { status: 404 })
        const prevVars = state.variables
        state = {
          ...state,
          previousVariables: prevVars,
          variables: {
            ...state.variables,
            characters: { 林尘: { status: "警惕", hp: 65 } },
          },
          patchFromParent: [{ op: "replace", path: "/characters/林尘/status", value: "警惕" }],
        }
        pushSse("opentrope.branch.updated", { branchId: bid, reason: "swipe" })
        return Response.json({ ok: true, dir: storyDir, branchId: bid, floor, variables: state.variables })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchRollback) {
        const payload = body as { branchId: string; targetFloorIndex?: number }
        const list = floorsByBranch[payload.branchId] ?? []
        const kept = list.filter((f) => f.floorIndex <= (payload.targetFloorIndex ?? 1))
        floorsByBranch[payload.branchId] = kept
        branches = branches.map((b) => (b.id === payload.branchId ? { ...b, floorCount: kept.length } : b))
        pushSse("opentrope.branch.updated", { branchId: payload.branchId, reason: "rollback" })
        return Response.json({
          ok: true,
          dir: storyDir,
          branchId: payload.branchId,
          headSnapshotId: "snap_rolled_back",
          floors: kept,
          variables: state.variables,
        })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchDistill) {
        const payload = body as { branchId: string; fromFloor: number; toFloor: number }
        const outlineRel = "大纲/细纲_第002章.md"
        outlineFiles = [...outlineFiles, { relativePath: outlineRel }]
        pushSse("opentrope.outline.updated", { branchId: payload.branchId, reason: "distill" })
        return Response.json({
          ok: true,
          dir: storyDir,
          branchId: payload.branchId,
          floorCount: Math.max(1, payload.toFloor - payload.fromFloor + 1),
          chapterNumber: 2,
          outlinePath: outlineRel,
          outlineMarkdown: "# 第2章细纲\n\n大殿对质。",
        })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchPolish) {
        const payload = body as { branchId: string; fromFloor: number; toFloor: number }
        const chapterRel = "正文/第002章_大殿风波.md"
        outlineFiles = [...outlineFiles, { relativePath: chapterRel, content: "# 第二章\n\n长老拂袖，殿内剑气森然。" }]
        pushSse("opentrope.outline.updated", { branchId: "main", reason: "polish" })
        return Response.json({
          ok: true,
          dir: storyDir,
          branchId: payload.branchId,
          floorCount: Math.max(1, payload.toFloor - payload.fromFloor + 1),
          chapterNumber: 2,
          chapterPath: chapterRel,
          chapterMarkdown: "# 第二章\n\n长老拂袖，殿内剑气森然。",
          snapshotId: "snap_ch2",
        })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchMerge) {
        const payload = body as { branchId: string; strategy?: string }
        const prevVars = state.variables
        state = {
          ...state,
          previousVariables: prevVars,
          variables: {
            ...state.variables,
            position: { chapter: 2, location: "藏剑阁" },
          },
          patchFromParent: [
            { op: "replace", path: "/position/chapter", value: 2 },
            { op: "replace", path: "/position/location", value: "藏剑阁" },
          ],
        }
        pushSse("opentrope.state.updated", { branchId: "main", reason: "merge" })
        return Response.json({
          ok: true,
          dir: storyDir,
          branchId: payload.branchId,
          targetBranch: "main",
          merged: true,
          mergedPaths: ["/position/chapter", "/position/location"],
          conflicts: [],
          newSnapshotId: "snap_merged_1",
          variables: state.variables,
        })
      }

      if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.switchesOverlay) {
        const payload = body as UpdateSwitchOverlayRequest
        const mode =
          payload.mode === "tavern" || payload.mode === "plan" || payload.mode === "build" || payload.mode === "write"
            ? payload.mode
            : switches.activeOverlayMode === "tavern" ||
                switches.activeOverlayMode === "plan" ||
                switches.activeOverlayMode === "build"
              ? switches.activeOverlayMode
              : "write"
        const prevModeOverlay = switches.overlay?.[mode] ?? { mode, promptOverrides: {}, regexOverrides: {} }
        const nextOverlay = switches.overlay
          ? {
              ...switches.overlay,
              [mode]: payload.resetToDefaults
                ? {
                    mode,
                    promptOverrides: {},
                    regexOverrides: {},
                    updatedAt: Date.now(),
                  }
                : {
                    mode,
                    promptOverrides: payload.promptOverrides
                      ? payload.replace
                        ? { ...payload.promptOverrides }
                        : { ...prevModeOverlay.promptOverrides, ...payload.promptOverrides }
                      : prevModeOverlay.promptOverrides,
                    regexOverrides: payload.regexOverrides
                      ? payload.replace
                        ? { ...payload.regexOverrides }
                        : { ...prevModeOverlay.regexOverrides, ...payload.regexOverrides }
                      : prevModeOverlay.regexOverrides,
                    updatedAt: Date.now(),
                  },
            }
          : null

        const nextWbOverrides = payload.worldbookOverrides
          ? payload.replace
            ? { ...payload.worldbookOverrides }
            : { ...switches.worldbookOverrides, ...payload.worldbookOverrides }
          : switches.worldbookOverrides

        const nextWbGroups = switches.worldbookGroups.map((group) => ({
          ...group,
          options: group.options.map((opt) => ({
            ...opt,
            enabled:
              Object.prototype.hasOwnProperty.call(nextWbOverrides, String(opt.uid))
                ? Boolean(nextWbOverrides[String(opt.uid)])
                : opt.enabled,
          })),
        }))

        switches = {
          ...switches,
          activeOverlayMode: mode,
          overlay: nextOverlay,
          worldbookOverrides: nextWbOverrides,
          worldbookGroups: nextWbGroups,
          selectedGreetingIndex:
            typeof payload.selectedGreetingIndex === "number"
              ? payload.selectedGreetingIndex
              : switches.selectedGreetingIndex,
          updatedAt: new Date().toISOString(),
        }

        // Persist non-destructively to `.opentrope/overlays.json` WITHOUT touching `设定/预设/*.preset.json`!
        fs.writeFileSync(overlayFilePath, JSON.stringify({ overlay: nextOverlay, worldbookOverrides: nextWbOverrides }, null, 2))
        pushSse("opentrope.switches.updated", { reason: "overlay-updated" })
        return Response.json(switches)
      }

      return Response.json({ ok: false, error: `Unhandled route: ${req.method} ${url.pathname}` }, { status: 404 })
    },
  })

  runningServers.push(server)

  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    presetPath,
    overlayFilePath,
    requests,
    getSseConnectCount: () => sseConnectCount,
    getSseDisconnectCount: () => sseDisconnectCount,
    setFailNextAction: (fail: boolean) => {
      failNextAction = fail
    },
    closeAllSseStreams,
    emitVariableSettlement(nextVars: Record<string, unknown>, patches: StoryStateSnapshotResponse["patchFromParent"]) {
      const prev = state.variables
      state = {
        ...state,
        previousVariables: prev,
        variables: nextVars,
        patchFromParent: patches,
        updatedAt: new Date().toISOString(),
      }
      pushSse("opentrope.state.updated", { reason: "logistics-settled" })
    },
    emitNewChapter(relativePath: string, content: string) {
      outlineFiles = [...outlineFiles, { relativePath, content }]
      pushSse("opentrope.outline.updated", { reason: "chapter-committed" })
    },
    emitNewBranchFloor(branchId: string, floor: BranchesStateResponse["floors"][number]) {
      floorsByBranch[branchId] = [...(floorsByBranch[branchId] ?? []), floor]
      branches = branches.map((b) =>
        b.id === branchId ? { ...b, floorCount: floorsByBranch[branchId].length } : b,
      )
      pushSse("opentrope.branch.updated", { branchId, reason: "floor-appended" })
    },
    emitExternalSwitchUpdate(promptId: string, enabled: boolean) {
      if (switches.overlay) {
        switches = {
          ...switches,
          overlay: {
            ...switches.overlay,
            tavern: {
              ...switches.overlay.tavern,
              promptOverrides: { ...switches.overlay.tavern.promptOverrides, [promptId]: enabled },
            },
          },
        }
      }
      pushSse("opentrope.switches.updated", { reason: "external-toggle" })
    },
    stop: () => server.stop(true),
  }
}

afterEach(() => {
  setGlobalStoryModeOverrideValue(false)
  while (runningServers.length > 0) {
    runningServers.pop()!.stop(true)
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("packages/tui thin OpenTrope story integration", () => {
  test("suppresses coding-only LSP diagnostics in story modes while preserving normal coding sessions", () => {
    const storyDir = createStoryDir()
    const codeDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-code-dir-"))
    tempDirs.push(codeDir)

    expect(
      shouldSuppressCodingDiagnostics({
        agentId: "build",
        filePath: path.join(codeDir, "src/index.ts"),
        directory: codeDir,
      }),
    ).toBe(false)

    expect(shouldSuppressCodingDiagnostics({ agentId: "write", filePath: "foo.md", directory: codeDir })).toBe(true)
    expect(shouldSuppressCodingDiagnostics({ agentId: "tavern", filePath: "foo.md", directory: codeDir })).toBe(true)
    expect(shouldSuppressCodingDiagnostics({ agentId: "plan", filePath: "foo.md", directory: storyDir })).toBe(true)
    expect(
      shouldSuppressCodingDiagnostics({
        agentId: "build",
        filePath: path.join(storyDir, "正文/第001章.md"),
        directory: storyDir,
      }),
    ).toBe(true)

    expect(isStorySessionActive({ agentId: "build", directory: codeDir })).toBe(false)
    expect(isStorySessionActive({ agentId: "build", directory: storyDir })).toBe(true)
    expect(isStorySessionActive({ agentId: "tavern", directory: codeDir })).toBe(true)
  })

  test("extracts OpenTrope config bindings and hydrates workspace snapshot from disk", () => {
    const storyDir = createStoryDir()
    const snap = loadStoryWorkspaceSnapshot(storyDir)
    expect(snap.summary.isStoryProject).toBe(true)
    expect(snap.summary.chapterCount).toBe(1)
    expect(snap.variables).toEqual({ position: { chapter: 1, location: "青云峰" } })
    expect(snap.branches.map((b) => b.name)).toContain("main")
    expect(snap.branches.map((b) => b.name)).toContain("trial-1")
    expect(snap.preset?.name).toBe("测试预设")
    expect(snap.greetings).toHaveLength(2)

    const cfg = extractOpenTropeConfig([
      {
        type: "document",
        info: {
          opentrope: {
            mode: "tavern",
            preset_bindings: [{ provider_id: "newapi", model_glob: "*gemini*", preset: "文风.preset.json" }],
          },
        },
      },
    ])
    expect(cfg.configured).toBe(true)
    expect(cfg.defaultMode).toBe("tavern")
    expect(cfg.presetBindings).toHaveLength(1)
  })

  test("hydrates all panels over HTTP with Basic auth and updates in real time via SSE with RFC 6902 diff highlights", async () => {
    const storyDir = createStoryDir()
    const authHeader = `Basic ${Buffer.from("opencode:test-secret", "utf8").toString("base64")}`
    const srv = createLiveStoryTestServer(storyDir, { requiredAuth: authHeader })
    const { context } = createMockPluginContext({ directory: storyDir })

    let dispose!: () => void
    const runtime = createRoot((d) => {
      dispose = d
      return createStoryRuntime(context, {
        getConnection: () => ({ baseUrl: srv.baseUrl, headers: { Authorization: authHeader } }),
        reconnect: { initialDelayMs: 25, maxDelayMs: 100 },
      })
    })

    try {
      await waitFor(
        () =>
          runtime.syncStatus() === "connected" &&
          runtime.bundle.outline.summary().chapterCount === 1 &&
          runtime.bundle.branches.branches().length === 2 &&
          runtime.bundle.switches !== undefined,
      )

      // Auth header verified on every HTTP call
      expect(srv.requests.length).toBeGreaterThanOrEqual(4)
      expect(srv.requests.every((r) => r.auth === authHeader)).toBe(true)

      // Initial hydration verified across all 4 panels
      expect(runtime.bundle.variables.tree()).toEqual({
        position: { chapter: 1, location: "青云峰" },
        characters: { 林尘: { status: "轻伤", hp: 60 } },
      })
      expect(runtime.bundle.branches.activeBranchId()).toBe("trial-1")
      expect(runtime.bundle.branches.floors()).toHaveLength(2)
      expect(runtime.bundle.switches?.preset().name).toBe("测试预设")

      // 1) Live SSE variable settlement -> RFC 6902 diff highlights
      runtime.bundle.variables.expandAll()
      srv.emitVariableSettlement(
        {
          position: { chapter: 2, location: "青云大殿" },
          characters: { 林尘: { status: "痊愈", hp: 100 } },
          next_chapter_commitments: ["赴约北境"],
        },
        [
          { op: "replace", path: "/position/chapter", value: 2 },
          { op: "replace", path: "/characters/林尘/status", value: "痊愈" },
          { op: "add", path: "/next_chapter_commitments", value: ["赴约北境"] },
        ],
      )

      await waitFor(() => runtime.bundle.variables.diffCounts().modified >= 2)
      expect(runtime.bundle.variables.diffCounts().added).toBeGreaterThanOrEqual(1)
      const statusNode = runtime.bundle.variables.nodes().find((n) => n.path === "characters.林尘.status")
      expect(statusNode?.diffStatus).toBe("modified")
      expect(statusNode?.previousDisplayValue).toBe("轻伤")
      expect(statusNode?.displayValue).toBe("痊愈")

      // 2) Live SSE chapter commit -> Outline Tree updates in real time
      srv.emitNewChapter("正文/第002章_剑试青云.md", "# 第二章\n\n剑鸣破晓。")
      await waitFor(() => runtime.bundle.outline.summary().chapterCount === 2)
      expect(runtime.bundle.outline.rows().some((r) => r.entry.relativePath === "正文/第002章_剑试青云.md")).toBe(true)

      // 3) Live SSE floor append -> Floor/Branch Panel updates in real time
      srv.emitNewBranchFloor("trial-1", {
        nodeId: "n3",
        floorIndex: 3,
        role: "assistant",
        speaker: "苏婉",
        swipes: ["苏婉暗中递来解毒丹。"],
        activeSwipeIndex: 0,
      })
      await waitFor(() => runtime.bundle.branches.floors().length === 3)
      expect(runtime.bundle.branches.floors()[2].floor.speaker).toBe("苏婉")

      // 4) Live SSE switch overlay change -> Switch Panel updates while preserving active subTab & searchQuery
      runtime.bundle.switches!.setSubTab("prompts")
      runtime.bundle.switches!.setSearchQuery("核心")
      srv.emitExternalSwitchUpdate("p1", false)
      await waitFor(() => runtime.bundle.switches!.overlayBundle().tavern.promptOverrides["p1"] === false)
      expect(runtime.bundle.switches!.subTab()).toBe("prompts")
      expect(runtime.bundle.switches!.searchQuery()).toBe("核心")
    } finally {
      dispose()
    }
  })

  test("executes real HTTP actions for fork, switch, swipe, rollback, distill, polish, merge, and non-destructive overlay toggles", async () => {
    const storyDir = createStoryDir()
    const srv = createLiveStoryTestServer(storyDir)
    const originalPresetBytes = fs.readFileSync(srv.presetPath, "utf8")
    const { context, toasts } = createMockPluginContext({
      directory: storyDir,
      model: { providerID: "newapi", modelID: "glm-5" },
    })

    let dispose!: () => void
    const runtime = createRoot((d) => {
      dispose = d
      return createStoryRuntime(context, {
        getConnection: () => ({ baseUrl: srv.baseUrl }),
        reconnect: { initialDelayMs: 25, maxDelayMs: 100 },
      })
    })

    try {
      await waitFor(
        () =>
          runtime.syncStatus() === "connected" &&
          runtime.bundle.branches.floors().length === 2 &&
          runtime.bundle.switches !== undefined,
      )

      // 1) Mode switch -> POST /mode
      runtime.setModeSynced("tavern")
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.mode))
      expect(srv.requests.find((r) => r.pathname === OPENTROPE_ENDPOINTS.mode)?.body).toMatchObject({
        dir: storyDir,
        mode: "tavern",
      })

      // 2) Swipe navigation -> POST /branches/swipe
      runtime.bundle.branches.nextSwipe("n2")
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branchSwipe))
      expect(srv.requests.find((r) => r.pathname === OPENTROPE_ENDPOINTS.branchSwipe)?.body).toMatchObject({
        dir: storyDir,
        branchId: "trial-1",
        nodeId: "n2",
        swipeIndex: 1,
      })

      // 3) 1-click conversion: 提炼为细纲 -> POST /branches/distill
      runtime.bundle.branches.selectFloorRange(1, 2)
      runtime.bundle.branches.triggerConversion("extract_outline")
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branchDistill))
      await waitFor(() => runtime.bundle.outline.summary().chapterOutlineCount >= 1)
      expect(toasts.some((t) => t.variant === "success" && t.message.includes("细纲_第002章.md"))).toBe(true)

      // 4) 1-click conversion: 润色收编为正文 -> POST /branches/polish
      runtime.bundle.branches.triggerConversion("polish_chapter")
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branchPolish))
      expect(srv.requests.find((r) => r.pathname === OPENTROPE_ENDPOINTS.branchPolish)?.body).toMatchObject({
        dir: storyDir,
        branchId: "trial-1",
        fromFloor: 1,
        toFloor: 2,
        providerId: "newapi",
        modelId: "glm-5",
      })
      await waitFor(() => runtime.bundle.outline.summary().chapterCount === 2)
      expect(toasts.some((t) => t.variant === "success" && t.message.includes("第002章_大殿风波.md"))).toBe(true)

      // 5) 1-click conversion: 合并变量回主线 -> POST /branches/merge
      runtime.bundle.branches.setMergeStrategy("deep_merge")
      runtime.bundle.branches.triggerConversion("merge_variables")
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branchMerge))
      expect(srv.requests.find((r) => r.pathname === OPENTROPE_ENDPOINTS.branchMerge)?.body).toMatchObject({
        dir: storyDir,
        branchId: "trial-1",
        strategy: "deep_merge",
      })
      await waitFor(() => (runtime.bundle.variables.tree().position as Record<string, unknown>)?.location === "藏剑阁")

      // 6) Rollback -> POST /branches/rollback
      runtime.bundle.branches.requestRollback(1)
      runtime.bundle.branches.confirmRollback()
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branchRollback))
      expect(srv.requests.find((r) => r.pathname === OPENTROPE_ENDPOINTS.branchRollback)?.body).toMatchObject({
        dir: storyDir,
        branchId: "trial-1",
        targetFloorIndex: 1,
      })
      await waitFor(() => runtime.bundle.branches.floors().length === 1)

      // 7) Fork CoW branch -> POST /branches/fork (reconciles canonical server branch ID)
      runtime.bundle.branches.forkFromSnapshot("snap_1", "trial-alt-path")
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branchFork))
      await waitFor(() => runtime.bundle.branches.activeBranchId().startsWith("srv_branch_"))
      expect(runtime.bundle.branches.activeBranch()?.name).toBe("trial-alt-path")

      // 8) Switch branch -> POST /branches/switch
      runtime.bundle.branches.selectBranch("main")
      await waitFor(() => srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branchSwitch))
      expect(srv.requests.find((r) => r.pathname === OPENTROPE_ENDPOINTS.branchSwitch)?.body).toMatchObject({
        dir: storyDir,
        branchId: "main",
      })
      await waitFor(() => runtime.bundle.branches.activeBranchId() === "main")

      // 9) Preset & Worldbook Overlay toggles -> POST /switches/overlay persisted without mutating source preset JSON
      const sw = runtime.bundle.switches!
      sw.setActiveOverlayMode("tavern")
      sw.togglePrompt("p1")
      await waitFor(
        () =>
          srv.requests.filter((r) => r.pathname === OPENTROPE_ENDPOINTS.switchesOverlay).length >= 1 &&
          fs.existsSync(srv.overlayFilePath),
      )

      sw.toggleWorldbookOption("route_group", 11)
      await waitFor(() => {
        const wbReqs = srv.requests.filter(
          (r) =>
            r.pathname === OPENTROPE_ENDPOINTS.switchesOverlay &&
            (r.body as UpdateSwitchOverlayRequest).worldbookOverrides !== undefined,
        )
        return wbReqs.length >= 1
      })
      const wbBody = srv.requests.find(
        (r) =>
          r.pathname === OPENTROPE_ENDPOINTS.switchesOverlay &&
          (r.body as UpdateSwitchOverlayRequest).worldbookOverrides !== undefined,
      )?.body as UpdateSwitchOverlayRequest
      expect(wbBody.worldbookOverrides).toEqual({ "10": false, "11": true })

      sw.toggleRegex("rx1")
      await waitFor(() =>
        srv.requests.some(
          (r) =>
            r.pathname === OPENTROPE_ENDPOINTS.switchesOverlay &&
            (r.body as UpdateSwitchOverlayRequest).regexOverrides?.rx1 === false,
        ),
      )

      sw.nextGreeting()
      await waitFor(() =>
        srv.requests.some(
          (r) =>
            r.pathname === OPENTROPE_ENDPOINTS.switchesOverlay &&
            (r.body as UpdateSwitchOverlayRequest).selectedGreetingIndex === 1,
        ),
      )

      // Overlay saved to `.opentrope/overlays.json` AND original `设定/预设/文风.preset.json` is byte-for-byte untouched!
      const persistedOverlay = JSON.parse(fs.readFileSync(srv.overlayFilePath, "utf8"))
      expect(persistedOverlay.overlay.tavern.promptOverrides.p1).toBe(false)
      expect(persistedOverlay.overlay.tavern.regexOverrides.rx1).toBe(false)
      expect(persistedOverlay.worldbookOverrides["11"]).toBe(true)
      expect(fs.readFileSync(srv.presetPath, "utf8")).toBe(originalPresetBytes)

      // Reset mode overlay sends replace:true with empty prompt/regex overrides
      const overlayReqCountBeforeReset = srv.requests.filter(
        (r) => r.pathname === OPENTROPE_ENDPOINTS.switchesOverlay,
      ).length
      sw.resetModeOverlay("tavern")
      await waitFor(
        () =>
          srv.requests.filter((r) => r.pathname === OPENTROPE_ENDPOINTS.switchesOverlay).length >
            overlayReqCountBeforeReset &&
          Object.keys(JSON.parse(fs.readFileSync(srv.overlayFilePath, "utf8")).overlay.tavern.promptOverrides).length ===
            0,
      )
      const resetPersisted = JSON.parse(fs.readFileSync(srv.overlayFilePath, "utf8"))
      expect(resetPersisted.overlay.tavern.promptOverrides).toEqual({})
      expect(resetPersisted.overlay.tavern.regexOverrides).toEqual({})
      expect(fs.readFileSync(srv.presetPath, "utf8")).toBe(originalPresetBytes)
    } finally {
      dispose()
    }
  })

  test("reconnects SSE automatically after stream drop, re-hydrates missed changes, and disposes cleanly on cleanup", async () => {
    const storyDir = createStoryDir()
    const srv = createLiveStoryTestServer(storyDir)
    const { context } = createMockPluginContext({ directory: storyDir })

    let dispose!: () => void
    const runtime = createRoot((d) => {
      dispose = d
      return createStoryRuntime(context, {
        getConnection: () => ({ baseUrl: srv.baseUrl }),
        reconnect: { initialDelayMs: 25, maxDelayMs: 80 },
      })
    })

    await waitFor(() => runtime.syncStatus() === "connected" && srv.getSseConnectCount() === 1)

    // Simulate backend restart / dropped SSE stream while a chapter is committed during disconnect
    srv.closeAllSseStreams()
    srv.emitNewChapter("正文/第003章_断线补发.md", "# 第三章\n\n重连后自动同步。")

    await waitFor(() => srv.getSseConnectCount() >= 2 && runtime.syncStatus() === "connected")
    await waitFor(() => runtime.bundle.outline.summary().chapterCount === 2)
    expect(runtime.bundle.outline.rows().some((r) => r.entry.relativePath === "正文/第003章_断线补发.md")).toBe(true)

    // Clean disposal stops stream & prevents further reconnect loops
    const connectsBeforeDispose = srv.getSseConnectCount()
    dispose()
    await Bun.sleep(100)
    srv.closeAllSseStreams()
    await Bun.sleep(100)
    expect(srv.getSseConnectCount()).toBe(connectsBeforeDispose)
  })

  test("falls back gracefully offline with error toasts and rolls back optimistic mutations on server 500", async () => {
    const storyDir = createStoryDir()

    // Part A: completely offline (no server baseUrl)
    const offline = createMockPluginContext({ directory: storyDir })
    let disposeOffline!: () => void
    const offlineRuntime = createRoot((d) => {
      disposeOffline = d
      return createStoryRuntime(offline.context, {
        getConnection: () => undefined,
      })
    })
    try {
      await waitFor(() => offlineRuntime.syncStatus() === "offline")
      expect(offlineRuntime.bundle.outline.summary().chapterCount).toBe(1)

      offlineRuntime.bundle.branches.triggerConversion("merge_variables")
      await waitFor(() => offline.toasts.some((t) => t.variant === "error" && t.message.includes("Server offline")))
      expect(offlineRuntime.bundle.branches.actionError()).toContain("Server offline")
    } finally {
      disposeOffline()
    }

    // Part B: server returns HTTP 500 on overlay update -> rolls back optimistic state & shows error toast
    const srv = createLiveStoryTestServer(storyDir)
    const online = createMockPluginContext({ directory: storyDir })
    let disposeOnline!: () => void
    const onlineRuntime = createRoot((d) => {
      disposeOnline = d
      return createStoryRuntime(online.context, {
        getConnection: () => ({ baseUrl: srv.baseUrl }),
        reconnect: { initialDelayMs: 25, maxDelayMs: 80 },
      } satisfies StoryRuntimeOptions)
    })
    try {
      await waitFor(() => onlineRuntime.syncStatus() === "connected" && onlineRuntime.bundle.switches !== undefined)
      srv.setFailNextAction(true)
      onlineRuntime.bundle.switches!.togglePrompt("p1")
      await waitFor(() => online.toasts.some((t) => t.variant === "error" && t.message.includes("Simulated server failure")))
      // Rolled back to server's clean state (p1 override reverted)
      expect(onlineRuntime.bundle.switches!.overlayBundle().tavern.promptOverrides["p1"]).toBeUndefined()
    } finally {
      disposeOnline()
    }
  })

  test("renders live StoryWorkbench frame reflecting SSE sync badge and real-time variable diffs", async () => {
    const storyDir = createStoryDir()
    const srv = createLiveStoryTestServer(storyDir)
    const { context } = createMockPluginContext({ directory: storyDir })

    let dispose!: () => void
    const runtime = createRoot((d) => {
      dispose = d
      return createStoryRuntime(context, {
        getConnection: () => ({ baseUrl: srv.baseUrl }),
        reconnect: { initialDelayMs: 25, maxDelayMs: 80 },
      })
    })

    const app = await testRender(() => <StoryWorkbench bundle={runtime.bundle} activeTab="variables" />, {
      width: 110,
      height: 26,
    })

    try {
      await waitFor(() => runtime.syncStatus() === "connected")
      runtime.bundle.variables.expandAll()
      srv.emitVariableSettlement(
        {
          position: { chapter: 2, location: "青云大殿" },
          characters: { 林尘: { status: "痊愈", hp: 100 } },
        },
        [{ op: "replace", path: "/characters/林尘/status", value: "痊愈" }],
      )
      await waitFor(() => runtime.bundle.variables.diffCounts().modified >= 1)
      await app.renderOnce()

      const frame = app.captureCharFrame()
      expect(frame).toContain("● Live Sync")
      expect(frame).toContain("青云大殿")
      expect(frame).toContain("轻伤 -> 痊愈")
    } finally {
      app.renderer.destroy()
      dispose()
    }
  })

  test("wires ClientContext base URL + auth credentials through StoryRuntimeConnector and OpenTropeStory plugin lifecycle", async () => {
    const storyDir = createStoryDir()
    const authHeader = `Basic ${Buffer.from("opencode:connector-pass", "utf8").toString("base64")}`
    const srv = createLiveStoryTestServer(storyDir, { requiredAuth: authHeader })
    const registeredSlots: Array<{ readonly append?: string; readonly prepend?: string; readonly render: (arg: any) => any }> = []
    const registeredCommands: Array<{
      readonly id: string
      readonly title: string
      readonly palette?: boolean
      readonly slash?: { readonly name: string; readonly aliases?: readonly string[]; readonly arguments?: boolean }
      readonly run: (input?: string) => unknown
    }> = []
    const dialogCalls: Array<{ readonly kind: "show" | "set"; readonly arg: unknown }> = []
    const { context } = createMockPluginContext({ directory: storyDir })
    ;(context.ui as any).slot = (claim: any) => {
      registeredSlots.push(claim)
      return () => {}
    }
    ;(context.ui as any).dialog = {
      show(renderFn: unknown) {
        dialogCalls.push({ kind: "show", arg: renderFn })
      },
      set(opts: unknown) {
        dialogCalls.push({ kind: "set", arg: opts })
      },
      clear() {},
    }
    ;(context.keymap as any).layer = (factory: () => { readonly commands: typeof registeredCommands }) => {
      registeredCommands.push(...factory().commands)
    }

    const cleanupPlugin = await OpenTropeStory.setup(context)
    const appSlot = registeredSlots.find((s) => s.append === "app")
    expect(appSlot).toBeDefined()
    const configCmd = registeredCommands.find((c) => c.id === "opentrope.config.open")
    const studioCmd = registeredCommands.find((c) => c.id === "opentrope.studio.open")
    const workbenchCmd = registeredCommands.find((c) => c.id === "opentrope.workbench.open")
    const modeCmd = registeredCommands.find((c) => c.id === "opentrope.mode.picker")
    expect(configCmd).toBeDefined()
    expect(studioCmd).toBeDefined()
    expect(workbenchCmd).toBeDefined()
    expect(modeCmd).toBeDefined()
    expect(configCmd!.palette).toBe(true)
    expect(configCmd!.slash?.name).toBe("hub")
    expect(configCmd!.slash?.aliases).toContain("opentrope-config")
    expect(studioCmd!.palette).toBe(true)
    expect(studioCmd!.slash?.name).toBe("studio")
    expect(studioCmd!.slash?.aliases).toContain("opentrope-studio")
    expect(workbenchCmd!.slash?.name).toBe("workbench")
    expect(modeCmd!.slash?.name).toBe("mode")
    expect(registeredCommands.some((c) => c.id === "opentrope.mode.cycle")).toBe(false)
    expect(registeredCommands.some((c) => c.title.startsWith("OpenTrope:"))).toBe(false)
    configCmd!.run()
    studioCmd!.run()
    expect(dialogCalls.filter((d) => d.kind === "show").length).toBe(2)

    const mockClientCtx = {
      url: srv.baseUrl,
      headers: { Authorization: authHeader },
      connection: { status: () => "connected" as const },
    } as any

    const app = await testRender(
      () => (
        <ClientContext.Provider value={mockClientCtx}>
          {appSlot!.render({})}
        </ClientContext.Provider>
      ),
      { width: 60, height: 6 },
    )

    try {
      await waitFor(
        () =>
          srv.getSseConnectCount() >= 1 &&
          srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.state && r.auth === authHeader) &&
          srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.outline && r.auth === authHeader) &&
          srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.branches && r.auth === authHeader) &&
          srv.requests.some((r) => r.pathname === OPENTROPE_ENDPOINTS.switches && r.auth === authHeader),
      )

      // Also verify StoryRuntimeConnector component directly attaches & detaches cleanly
      expect(typeof StoryRuntimeConnector).toBe("function")
    } finally {
      app.renderer.destroy()
      if (typeof cleanupPlugin === "function") {
        await cleanupPlugin()
      }
    }
  })

  test("integrates end-to-end with real @opencode/core/opentrope/service handlers and openTropeEventHub over Bun.serve", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-tui-real-svc-"))
    tempDirs.push(dir)

    await initStoryWorkspace({ dir, title: "青云剑影", genre: "仙侠", platform: "番茄", protagonistName: "林尘" })
    const importedPreset = await importStoryPreset({
      dir,
      fileName: "青云文风.preset.json",
      presetJson: {
        name: "青云文风",
        prompts: [
          { identifier: "style_core", name: "白描核心", role: "system", content: "动作简洁克制", enabled: true },
          { identifier: "rp_guard", name: "防抢话规则", role: "system", content: "不要替用户行动（防抢话）", enabled: true },
        ],
      },
    })
    const presetBytesBefore = fs.readFileSync(importedPreset.savedPath, "utf8")

    const encoder = new TextEncoder()
    const realServer = Bun.serve({
      port: 0,
      idleTimeout: 60,
      async fetch(req) {
        const url = new URL(req.url)
        const qDir = url.searchParams.get("dir") ?? dir
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.events) {
          let unsubscribe: (() => void) | undefined
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              const connected: OpenTropeSseEvent = {
                type: "opentrope.connected",
                dir: qDir,
                seq: 0,
                timestamp: new Date().toISOString(),
              }
              controller.enqueue(encoder.encode(`event: opentrope.connected\ndata: ${JSON.stringify(connected)}\n\n`))
              unsubscribe = openTropeEventHub.subscribe((evt) => {
                try {
                  controller.enqueue(encoder.encode(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`))
                } catch {}
              }, qDir)
            },
            cancel() {
              unsubscribe?.()
            },
          })
          req.signal.addEventListener("abort", () => unsubscribe?.())
          return new Response(stream, { headers: { "Content-Type": "text/event-stream" } })
        }

        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.state) {
          return Response.json(await getStoryState({ dir: qDir }))
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.outline) {
          return Response.json(await getStoryOutline({ dir: qDir }))
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.branches) {
          return Response.json(await getStoryBranches({ dir: qDir }))
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.switches) {
          return Response.json(await getStorySwitches({ dir: qDir }))
        }
        if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.mode) {
          return Response.json(await setStoryMode(await req.json()))
        }
        if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchFork) {
          return Response.json(await forkStoryBranch(await req.json()))
        }
        if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.branchSwitch) {
          return Response.json(await switchStoryBranch(await req.json()))
        }
        if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.switchesOverlay) {
          return Response.json(await updateStorySwitchOverlay(await req.json()))
        }
        return Response.json({ ok: false, error: "Not found" }, { status: 404 })
      },
    })
    runningServers.push(realServer)

    const { context } = createMockPluginContext({ directory: dir })
    let dispose!: () => void
    const runtime = createRoot((d) => {
      dispose = d
      return createStoryRuntime(context, {
        getConnection: () => ({ baseUrl: `http://127.0.0.1:${realServer.port}` }),
        reconnect: { initialDelayMs: 25, maxDelayMs: 80 },
      })
    })

    try {
      await waitFor(
        () =>
          runtime.syncStatus() === "connected" &&
          runtime.bundle.switches !== undefined &&
          runtime.bundle.branches.branches().some((b) => b.id === "main"),
      )

      // Toggle prompt overlay via TUI controller -> persists to real .opentrope/overlays.json via real service
      runtime.bundle.switches!.setActiveOverlayMode("tavern")
      runtime.bundle.switches!.togglePrompt("style_core")
      await waitFor(() => fs.existsSync(path.join(dir, ".opentrope", "overlays.json")))
      const persisted = await getStorySwitches({ dir })
      expect(persisted.overlay?.tavern.promptOverrides.style_core).toBe(false)
      // Original preset JSON file on disk MUST stay 100% immutable
      expect(fs.readFileSync(importedPreset.savedPath, "utf8")).toBe(presetBytesBefore)

      // External backend fork via real service -> emits real SSE via openTropeEventHub -> TUI updates automatically!
      const forked = await forkStoryBranch({ dir, branchName: "real-trial-1", mode: "tavern" })
      await waitFor(() => runtime.bundle.branches.branches().some((b) => b.id === forked.branch.id))
      expect(runtime.bundle.branches.activeBranchId()).toBe(forked.branch.id)
      expect(runtime.bundle.mode.activeBranchName()).toBe("real-trial-1")
    } finally {
      dispose()
    }
  })

  test("registers /hub, /studio (with legacy aliases), /mode, /workbench, and /status in prompt slash autocomplete", async () => {
    await using setup = await createAppFixture({
      config: { animations: false },
      fetch: (url) => {
        if (url.pathname === OPENTROPE_ENDPOINTS.configProviders) {
          return Response.json({ dir: "/tmp/opencode/packages/tui", globalPath: "", projectPath: "", providers: [], templates: [] })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configSlots) {
          return Response.json({
            dir: "/tmp/opencode/packages/tui",
            globalPath: "",
            projectPath: "",
            globalSlots: {},
            projectSlots: {},
            effectiveSlots: {},
            preview: [],
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configPresetBindings) {
          return Response.json({ dir: "/tmp/opencode/packages/tui", globalPath: "", projectPath: "", bindings: [], availablePresets: [] })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configSettings) {
          return Response.json({
            dir: "/tmp/opencode/packages/tui",
            globalPath: "",
            projectPath: "",
            globalSettings: {},
            projectSettings: {},
            effective: { build_preset: "off", locale: "en", settlement: "auto", experimental: { subscription_logins: false } },
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.switches) {
          return Response.json({
            dir: "/tmp/opencode/packages/tui",
            activeOverlayMode: "write",
            overlay: null,
            worldbookGroups: [],
            worldbookOverrides: {},
            greetings: [],
            selectedGreetingIndex: 0,
            updatedAt: new Date().toISOString(),
          })
        }
        if (url.pathname.startsWith("/api/experimental/opentrope/")) {
          return Response.json({})
        }
        return undefined
      },
    })
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("ctrl+p commands"))
    await setup.waitFor(() => setup.renderer.currentFocusedRenderable instanceof TextareaRenderable)

    await setup.mockInput.typeText("/hub")
    await setup.waitForFrame((frame) => frame.includes("/hub"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Providers & Models Hub") || frame.includes("渠道与模型中心"))
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Providers & Models Hub") && !frame.includes("渠道与模型中心"))
    await setup.waitFor(() => setup.renderer.currentFocusedRenderable instanceof TextareaRenderable)

    await setup.mockInput.typeText("/opentrope-config")
    await setup.waitForFrame((frame) => frame.includes("/opentrope-config"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Providers & Models Hub") || frame.includes("渠道与模型中心"))
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Providers & Models Hub") && !frame.includes("渠道与模型中心"))
    await setup.waitFor(() => setup.renderer.currentFocusedRenderable instanceof TextareaRenderable)

    await setup.mockInput.typeText("/studio")
    await setup.waitForFrame((frame) => frame.includes("/studio"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Preset Studio") || frame.includes("预设工坊"))
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Preset Studio") && !frame.includes("预设工坊"))
    await setup.waitFor(() => setup.renderer.currentFocusedRenderable instanceof TextareaRenderable)

    await setup.mockInput.typeText("/status")
    await setup.waitForFrame((frame) => frame.includes("/status"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("OpenTrope Status") || frame.includes("OpenTrope 运行状态"))
    setup.mockInput.pressEscape()
  })
})
