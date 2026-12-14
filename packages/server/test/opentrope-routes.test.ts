import { afterEach, describe, expect, test } from "bun:test"
import { createMinimalPng, decodeCardFromPng, encodeCardToPng } from "@opentrope/tavern-compat"
import { StoryStateStore } from "@opentrope/story-state"
import { Layer, Option } from "effect"
import { HttpRouter } from "effect/http"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { ServerAuth } from "../src/auth"
import { ServerFetch } from "../src/fetch"
import { Effect } from "effect"
import {
  OPENTROPE_ENDPOINTS,
  OpenTropeApiError,
  OpenTropeRoutes,
  createOpenTropeClient,
  type OpenTropeSseEvent,
} from "../src/routes/opentrope"

const tempDirs: string[] = []
const runningServers: Array<{ readonly stop: () => Promise<void> }> = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function startTestServer(password?: string): Promise<{ readonly url: string; readonly stop: () => Promise<void> }> {
  const auth = ServerAuth.Config.configLayer({
    password: password ? Option.some(password) : Option.none(),
  })
  const routesLayer = OpenTropeRoutes.layer.pipe(Layer.provide(auth))
  const { handler, dispose } = HttpRouter.toWebHandler(routesLayer, { disableLogger: true })
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => handler(request),
  })
  const stop = async () => {
    server.stop(true)
    await dispose()
  }
  const entry = { url: server.url.toString().replace(/\/$/, ""), stop }
  runningServers.push({ stop })
  return entry
}

const ORIGINAL_OPENTROPE_CONFIG_DIR = process.env.OPENTROPE_CONFIG_DIR

afterEach(async () => {
  if (ORIGINAL_OPENTROPE_CONFIG_DIR === undefined) {
    delete process.env.OPENTROPE_CONFIG_DIR
  } else {
    process.env.OPENTROPE_CONFIG_DIR = ORIGINAL_OPENTROPE_CONFIG_DIR
  }
  while (runningServers.length > 0) {
    await runningServers.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("OpenTrope HTTP + SSE Routes (/api/experimental/opentrope/*)", () => {
  test("enforces ServerAuth Basic credentials when server password is set", async () => {
    const dir = makeTempDir("ot-srv-auth-")
    const server = await startTestServer("top-secret")

    const unauthClient = createOpenTropeClient({ baseUrl: server.url, defaultDir: dir })
    await expect(unauthClient.getState()).rejects.toBeInstanceOf(OpenTropeApiError)

    const authClient = createOpenTropeClient({
      baseUrl: server.url,
      defaultDir: dir,
      auth: { password: "top-secret" },
    })
    const state = await authClient.getState()
    expect(state.dir).toBe(path.resolve(dir))
    expect(state.initialized).toBe(false)
  })

  test("mounts /api/experimental/opentrope/* cleanly inside the full ServerFetch (createEmbeddedRoutes) router", async () => {
    const dir = makeTempDir("ot-srv-embedded-")
    const configDir = makeTempDir("ot-srv-embedded-cfg-")
    const response = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const handler = yield* ServerFetch.make({
            app: { version: "0.1.0-alpha.0" },
            database: { path: ":memory:" },
            config: { project: false, directory: configDir },
            models: { fetch: false },
            fs: { filewatcher: false },
          })
          return yield* Effect.promise(() =>
            handler(new Request(`http://opentrope.local${OPENTROPE_ENDPOINTS.state}?dir=${encodeURIComponent(dir)}`)),
          )
        }),
      ),
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { dir: string; initialized: boolean }
    expect(body.dir).toBe(path.resolve(dir))
    expect(body.initialized).toBe(false)
  })

  test("executes full HTTP + real-time SSE lifecycle: init -> import-card/preset/chat -> branches/fork/swipe/distill/polish/merge -> switches/overlay -> export-card", async () => {
    const dir = makeTempDir("ot-srv-e2e-")
    const fixtureDir = makeTempDir("ot-srv-fixtures-")
    const server = await startTestServer()
    const client = createOpenTropeClient({ baseUrl: server.url, defaultDir: dir })

    // 1. Open live SSE event stream BEFORE mutations
    const sseEvents: OpenTropeSseEvent[] = []
    const sub = client.subscribeEvents({
      dir,
      onEvent: (evt) => sseEvents.push(evt),
    })

    try {
      // Wait for initial opentrope.connected frame
      const waitForEvent = async (predicate: (e: OpenTropeSseEvent) => boolean, timeoutMs = 3000) => {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          if (sseEvents.some(predicate)) return
          await new Promise((r) => setTimeout(r, 20))
        }
        throw new Error(`Timed out waiting for SSE event. Saw: ${sseEvents.map((e) => `${e.type}:${e.reason ?? ""}`).join(", ")}`)
      }

      await waitForEvent((e) => e.type === "opentrope.connected")

      // 2. POST /init
      const initRes = await client.init({
        title: "沧澜剑录",
        genre: "古典仙侠",
        platform: "起点",
        mode: "long",
        protagonistName: "陆沉",
      })
      expect(initRes.ok).toBe(true)
      expect(initRes.format).toBe("long")
      expect(fs.existsSync(initRes.configPath)).toBe(true)
      expect(initRes.stateDbPath && fs.existsSync(initRes.stateDbPath)).toBe(true)
      await waitForEvent((e) => e.type === "opentrope.state.updated" && e.reason === "init")

      // 3. POST /import-card (two synthetic cards with shared world entry -> tests dedup + initvar + route seed)
      const sharedWorldEntry = {
        id: 100,
        keys: ["沧澜界", "灵脉"],
        comment: "[rule] 沧澜灵脉铁律",
        content: "灵脉枯竭百年，宗门争夺灵石矿脉。",
        constant: true,
        insertion_order: 5,
        enabled: true,
        position: "before_char",
      }
      const cardA = {
        spec: "chara_card_v3" as const,
        spec_version: "3.0" as const,
        data: {
          name: "白清霜",
          description: "沧澜剑宗长老。",
          personality: "冷冽果断",
          scenario: "矿脉夜战",
          first_mes: "默认开场白：雪落剑台。",
          alternate_greetings: ["备选路线一：密林伏击，陆沉持剑截杀。"],
          mes_example: "",
          creator_notes: "",
          system_prompt: "",
          post_history_instructions: "",
          tags: ["xianxia"],
          creator: "synthetic-test",
          character_version: "1.0",
          extensions: {},
          character_book: {
            name: "白清霜世界书",
            entries: [
              sharedWorldEntry,
              {
                id: 101,
                keys: ["剑印"],
                comment: "[character] 白清霜剑印",
                content: "白清霜眉心有霜月剑印。",
                insertion_order: 20,
                enabled: true,
                position: "after_char",
              },
              {
                id: 102,
                keys: [],
                comment: "[initvar]",
                content: '{"realm": "筑基初期", "affinity": {"白清霜": 10}}',
                insertion_order: 1,
                enabled: true,
                position: "before_char",
              },
            ],
          },
        },
      }
      const cardB = {
        spec: "chara_card_v3" as const,
        spec_version: "3.0" as const,
        data: {
          name: "玄冥子",
          description: "魔宗长老。",
          personality: "阴鸷",
          scenario: "矿脉夜战",
          first_mes: "玄冥子冷笑一声。",
          alternate_greetings: [],
          mes_example: "",
          creator_notes: "",
          system_prompt: "",
          post_history_instructions: "",
          tags: ["xianxia"],
          creator: "synthetic-test",
          character_version: "1.0",
          extensions: {},
          character_book: {
            name: "玄冥子世界书",
            entries: [sharedWorldEntry],
          },
        },
      }

      const cardAPng = path.join(fixtureDir, "bai.png")
      const cardBJson = path.join(fixtureDir, "xuan.json")
      fs.writeFileSync(cardAPng, encodeCardToPng(createMinimalPng(), cardA as never))
      fs.writeFileSync(cardBJson, JSON.stringify(cardB, null, 2), "utf-8")

      const importCardRes = await client.importCard({
        files: [cardAPng, cardBJson],
        protagonistName: "陆沉",
        routeIndex: 1,
        seedChapterOutline: true,
        dedup: true,
      })
      expect(importCardRes.ok).toBe(true)
      expect(importCardRes.cards.length).toBe(2)
      expect(importCardRes.deduplicated).toBe(true)
      expect(importCardRes.dedupStats?.duplicatesRemoved).toBeGreaterThanOrEqual(1)
      expect(importCardRes.initVarApplied).toBe(true)
      expect(importCardRes.outlineSeedPath && fs.existsSync(importCardRes.outlineSeedPath)).toBe(true)

      // 4. POST /import-preset + verify non-destructive overlay toggle via POST /switches/overlay
      const presetFixture = {
        name: "XianxiaMasterPreset",
        temperature: 1.05,
        top_p: 0.94,
        openai_max_tokens: 4096,
        prompts: [
          { identifier: "main", name: "Main", role: "system", content: "仙侠古风叙事。", enabled: true },
          { identifier: "anti_impersonation", name: "Anti Impersonation", role: "system", content: "严禁替{{user}}说话。", enabled: true },
          { identifier: "chatHistory", name: "Chat History", marker: true, enabled: true },
        ],
      }
      const presetFixturePath = path.join(fixtureDir, "xianxia.preset.json")
      fs.writeFileSync(presetFixturePath, JSON.stringify(presetFixture, null, 2), "utf-8")

      const presetRes = await client.importPreset({
        file: presetFixturePath,
        providerId: "newapi",
        modelGlob: "*glm*",
      })
      expect(presetRes.ok).toBe(true)
      expect(presetRes.binding?.provider_id).toBe("newapi")
      expect(presetRes.binding?.model_glob).toBe("*glm*")
      const originalPresetBytes = fs.readFileSync(presetRes.savedPath, "utf-8")

      const switchesBefore = await client.getSwitches()
      expect(switchesBefore.preset?.id).toBe(presetRes.presetId)

      const switchesAfter = await client.updateSwitchOverlay({
        presetId: presetRes.presetId,
        mode: "write",
        promptOverrides: { anti_impersonation: false },
        selectedGreetingIndex: 1,
      })
      expect(switchesAfter.overlay?.write.promptOverrides.anti_impersonation).toBe(false)
      expect(switchesAfter.selectedGreetingIndex).toBe(1)
      // Verify source preset file is 100% untouched (non-destructive overlay!)
      expect(fs.readFileSync(presetRes.savedPath, "utf-8")).toBe(originalPresetBytes)

      // 5. Seed a chapter & floors on a forked branch, then test swipe, distill, polish, merge, rollback
      const stateAfterCard = await client.getState()
      expect(stateAfterCard.initialized).toBe(true)
      expect((stateAfterCard.variables as Record<string, unknown>).realm).toBe("筑基初期")

      const forkRes = await client.forkBranch({ branchName: "rehearsal-1", mode: "tavern" })
      expect(forkRes.ok).toBe(true)
      expect(forkRes.branch.name).toBe("rehearsal-1")

      // Append 2 RP floors (one with 2 swipes & a variable patch) directly into StoryStateStore
      let swipeNodeId = ""
      let firstFloorId = ""
      const store = new StoryStateStore({ projectRoot: dir, autoSyncFiles: true })
      try {
        const f1 = store.appendFloor(forkRes.activeBranchId, {
          role: "user",
          title: "陆沉",
          content: "我抽出断剑迎向白清霜。",
          metadata: { speaker: "陆沉" },
        })
        firstFloorId = f1.id
        const f2 = store.appendFloor(forkRes.activeBranchId, {
          role: "assistant",
          title: "白清霜",
          content: "白清霜剑气一敛，微微颔首。",
          patches: [{ op: "replace", path: "/realm", value: "筑基中期" }],
          metadata: { speaker: "白清霜" },
        })
        store.addSwipe(f2.id, {
          content: "白清霜霜剑出鞘三寸，寒芒逼退玄冥子。",
          patches: [{ op: "replace", path: "/realm", value: "筑基巅峰" }],
          activate: false,
        })
        swipeNodeId = f2.id
      } finally {
        store.close()
      }

      const branchesState = await client.getBranches({ branch: forkRes.activeBranchId })
      expect(branchesState.floors.length).toBe(2)

      // Swipe to alternate version (and verify per-swipe variable snapshot switches too!)
      const swipeRes = await client.swipeFloor({ nodeId: swipeNodeId, delta: 1 })
      expect(swipeRes.floor.activeSwipeIndex).toBe(1)
      expect(swipeRes.floor.swipes[1]).toContain("霜剑出鞘三寸")
      expect((swipeRes.variables as Record<string, unknown>).realm).toBe("筑基巅峰")

      // Distill floors to chapter outline
      const distillRes = await client.distillFloors({
        branchId: forkRes.activeBranchId,
        fromFloor: 1,
        toFloor: 2,
        chapterNumber: 1,
        chapterTitle: "剑台初试",
      })
      expect(distillRes.ok).toBe(true)
      expect(fs.existsSync(distillRes.outlinePath)).toBe(true)

      // Polish floors into chapter prose
      const polishRes = await client.polishFloors({
        branchId: forkRes.activeBranchId,
        fromFloor: 1,
        toFloor: 2,
        chapterNumber: 1,
        chapterTitle: "剑台初试",
        pov: "third",
        protagonistName: "陆沉",
      })
      expect(polishRes.ok).toBe(true)
      expect(fs.existsSync(polishRes.chapterPath)).toBe(true)

      // Merge branch variables back into main
      const mergeRes = await client.mergeBranch({
        branchId: forkRes.activeBranchId,
        strategy: "deep_merge",
      })
      expect(mergeRes.ok).toBe(true)
      expect(mergeRes.merged).toBe(true)
      expect((mergeRes.variables as Record<string, unknown>).realm).toBe("筑基巅峰")
      await waitForEvent((e) => e.type === "opentrope.state.updated" && e.reason === "merge")

      // Rollback rehearsal branch to floor 1
      const rollbackRes = await client.rollbackBranch({
        branchId: forkRes.activeBranchId,
        targetSnapshotId: firstFloorId,
      })
      expect(rollbackRes.headSnapshotId).toBe(firstFloorId)

      // Switch back to main
      const switchRes = await client.switchBranch({ branchId: "main" })
      expect(switchRes.activeBranchId).toBe("main")

      // 6. GET /outline reflects newly generated settings, outlines, and chapter
      const outline = await client.getOutline()
      expect(outline.summary.isStoryProject).toBe(true)
      expect(outline.summary.chapterCount).toBeGreaterThanOrEqual(1)
      expect(outline.summary.chapterOutlineCount).toBeGreaterThanOrEqual(1)

      // 7. POST /export-card -> CCv3 PNG with embedded lorebook + lossless decode check
      const exportedPngPath = path.join(fixtureDir, "exported.png")
      const exportRes = await client.exportCard({
        character: "白清霜",
        outPath: exportedPngPath,
        format: "png",
        includeLorebook: true,
      })
      expect(exportRes.ok).toBe(true)
      expect(exportRes.includedLorebookEntries).toBeGreaterThanOrEqual(1)
      const decoded = decodeCardFromPng(new Uint8Array(fs.readFileSync(exportedPngPath)))
      expect(decoded.card.data.name).toBe("白清霜")
      expect(decoded.card.data.character_book?.entries.length).toBeGreaterThanOrEqual(1)

      // 8. POST /import-chat (.jsonl dual-mode)
      const chatDir = makeTempDir("ot-srv-chat-")
      const jsonlLines = [
        JSON.stringify({ user_name: "陆沉", character_name: "白清霜", chat_metadata: { variables: { chapter_hint: 1 } } }),
        JSON.stringify({ name: "白清霜", is_user: false, mes: "雪夜矿脉外，她提剑而立。" }),
        JSON.stringify({ name: "陆沉", is_user: true, mes: "我拔剑迎敌" }),
      ].join("\n")
      const chatRes = await client.importChat({
        dir: chatDir,
        bookTitle: "雪夜剑录",
        chatContent: jsonlLines,
        sourceFormat: "jsonl",
        proseMode: "literary_recast",
      })
      expect(chatRes.ok).toBe(true)
      expect(chatRes.restoredFloorCount).toBe(2)
      expect(chatRes.chapters.length).toBeGreaterThanOrEqual(1)
    } finally {
      sub.close()
      await sub.closed
    }
  })

  test("serves /config/* CRUD routes, project secret guard, and /config/providers/probe", async () => {
    const dir = makeTempDir("ot-srv-cfg-proj-")
    const configDir = makeTempDir("ot-srv-cfg-global-")
    process.env.OPENTROPE_CONFIG_DIR = configDir

    const upstream = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === "/v1/models" && req.headers.get("authorization") === "Bearer mock-probe-secret") {
          return Response.json({
            data: [{ id: "mock-model-a" }, { id: "mock-model-b" }],
          })
        }
        return new Response("Unauthorized or Not Found", { status: 401 })
      },
    })

    try {
      const server = await startTestServer()
      const client = createOpenTropeClient({ baseUrl: server.url, defaultDir: dir })

      // 1. Initial GET /config/providers
      const initialProviders = await client.getConfigProviders({ dir })
      expect(initialProviders.globalPath.startsWith(path.resolve(configDir))).toBe(true)
      expect(initialProviders.providers).toHaveLength(0)
      expect(initialProviders.templates.length).toBeGreaterThan(0)

      // 2. Reject plaintext secret on BOTH project and global scopes (HTTP 400)
      for (const scope of ["project", "global"] as const) {
        let rejectedError: unknown
        try {
          await client.upsertConfigProvider({
            dir,
            scope,
            id: `unsafe-${scope}`,
            protocol: "openai-compatible",
            baseURL: `http://127.0.0.1:${upstream.port}/v1`,
            apiKey: "sk-plaintext-disallowed",
          })
        } catch (err) {
          rejectedError = err
        }
        expect(rejectedError).toBeInstanceOf(OpenTropeApiError)
        expect((rejectedError as OpenTropeApiError).status).toBe(400)
      }

      // 3. Upsert provider into global scope using {env:...} & probe discovered models
      const prevEnvSecret = process.env.MOCK_PROBE_SECRET
      process.env.MOCK_PROBE_SECRET = "mock-probe-secret"
      try {
        const afterUpsert = await client.upsertConfigProvider({
          dir,
          scope: "global",
          id: "mock-gw",
          protocol: "openai-compatible",
          baseURL: `http://127.0.0.1:${upstream.port}/v1`,
          apiKey: "{env:MOCK_PROBE_SECRET}",
        })
        expect(afterUpsert.providers.some((p) => p.id === "mock-gw" && p.scope === "global" && p.hasApiKey)).toBe(true)

        const probe = await client.probeConfigProvider({
          dir,
          providerId: "mock-gw",
          protocol: "openai-compatible",
          baseURL: `http://127.0.0.1:${upstream.port}/v1`,
        })
        expect(probe.ok).toBe(true)
        expect(probe.models.map((m) => m.id)).toEqual(["mock-model-a", "mock-model-b"])
      } finally {
        if (prevEnvSecret === undefined) {
          delete process.env.MOCK_PROBE_SECRET
        } else {
          process.env.MOCK_PROBE_SECRET = prevEnvSecret
        }
      }

      // 4. Slots CRUD
      const initialSlots = await client.getConfigSlots({ dir })
      expect(initialSlots.preview.length).toBeGreaterThan(0)
      const updatedSlots = await client.updateConfigSlots({
        dir,
        scope: "project",
        models: {
          main: "mock-gw/mock-model-a",
          planner: "mock-gw/mock-model-b",
        },
      })
      expect(updatedSlots.effectiveSlots.main).toBe("mock-gw/mock-model-a")
      expect(updatedSlots.effectiveSlots.planner).toBe("mock-gw/mock-model-b")

      // 5. Preset bindings CRUD
      const afterBinding = await client.upsertConfigPresetBinding({
        dir,
        scope: "project",
        binding: {
          provider_id: "mock-gw",
          model_glob: "mock-*",
          preset: "default.json",
          priority: 10,
          enabled: true,
        },
      })
      expect(afterBinding.bindings).toHaveLength(1)
      expect(afterBinding.bindings[0]!.binding.provider_id).toBe("mock-gw")

      const listedBindings = await client.getConfigPresetBindings({ dir })
      expect(listedBindings.bindings).toHaveLength(1)

      const afterDeleteBinding = await client.deleteConfigPresetBinding({
        dir,
        scope: "project",
        index: 0,
      })
      expect(afterDeleteBinding.bindings).toHaveLength(0)

      // 6. Settings CRUD
      const initialSettings = await client.getConfigSettings({ dir })
      expect(initialSettings.effective.locale).toBe("en")
      const updatedSettings = await client.updateConfigSettings({
        dir,
        scope: "global",
        build_preset: "light",
        locale: "zh",
        experimental: { subscription_logins: true },
      })
      expect(updatedSettings.effective.build_preset).toBe("light")
      expect(updatedSettings.effective.locale).toBe("zh")
      expect(updatedSettings.effective.experimental.subscription_logins).toBe(true)

      // 7. Delete provider
      const afterDeleteProvider = await client.deleteConfigProvider({
        dir,
        scope: "global",
        id: "mock-gw",
      })
      expect(afterDeleteProvider.providers.some((p) => p.id === "mock-gw")).toBe(false)
    } finally {
      upstream.stop(true)
    }
  })

  test("serves POST /state/variables (RFC 6902 patch + undo + SSE + 400 validation)", async () => {
    const dir = makeTempDir("ot-srv-varpatch-")
    const server = await startTestServer()
    const client = createOpenTropeClient({ baseUrl: server.url, defaultDir: dir })

    const sseEvents: OpenTropeSseEvent[] = []
    const sub = client.subscribeEvents({
      dir,
      onEvent: (evt) => sseEvents.push(evt),
    })

    try {
      const waitForEvent = async (predicate: (e: OpenTropeSseEvent) => boolean, timeoutMs = 3000) => {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          if (sseEvents.some(predicate)) return
          await new Promise((r) => setTimeout(r, 20))
        }
        throw new Error(`Timed out waiting for SSE event. Saw: ${sseEvents.map((e) => `${e.type}:${e.reason ?? ""}`).join(", ")}`)
      }

      await waitForEvent((e) => e.type === "opentrope.connected")

      await client.init({
        title: "变量编辑测试",
        genre: "悬疑",
        mode: "long",
        protagonistName: "沈青",
      })

      const beforeState = await client.getState({ dir })
      expect(beforeState.settlement).toBe("auto")

      const patched = await client.patchVariables({
        dir,
        summaryNote: "手动设置线索",
        patch: [
          { op: "replace", path: "/position/scene", value: "钟楼密室" },
          { op: "add", path: "/manual_clue", value: "青铜怀表" },
        ],
      })
      expect(patched.ok).toBe(true)
      expect(patched.undone).toBeFalsy()
      expect((patched.variables.position as Record<string, unknown>).scene).toBe("钟楼密室")
      expect(patched.variables.manual_clue).toBe("青铜怀表")
      expect(patched.patchFromParent.length).toBeGreaterThan(0)
      await waitForEvent((e) => e.type === "opentrope.state.updated" && e.reason === "variables-patched")

      // Checkpoint snapshots must NOT pollute RP floors list
      const branches = await client.getBranches({ dir })
      expect(branches.floors).toHaveLength(0)

      // Derived file synced
      const varsFile = JSON.parse(fs.readFileSync(path.join(dir, "追踪", "variables.current.json"), "utf-8")) as Record<
        string,
        unknown
      >
      expect(varsFile.manual_clue).toBe("青铜怀表")

      // Undo restores prior state
      const undone = await client.patchVariables({ dir, undo: true })
      expect(undone.ok).toBe(true)
      expect(undone.undone).toBe(true)
      expect(undone.variables.manual_clue).toBeUndefined()
      await waitForEvent((e) => e.type === "opentrope.state.updated" && e.reason === "variables-undo")

      // Invalid patch request returns HTTP 400
      let invalidErr: unknown
      try {
        await client.patchVariables({ dir, patch: [] })
      } catch (err) {
        invalidErr = err
      }
      expect(invalidErr).toBeInstanceOf(OpenTropeApiError)
      expect((invalidErr as OpenTropeApiError).status).toBe(400)
    } finally {
      sub.close()
    }
  })

  test("serves POST /config/providers/migrate for env mode (standalone) and credential mode (ServerFetch + Credential.Service)", async () => {
    const dir = makeTempDir("ot-srv-migrate-proj-")
    const configDir = makeTempDir("ot-srv-migrate-global-")
    process.env.OPENTROPE_CONFIG_DIR = configDir

    // Seed legacy plaintext keys in project and global opentrope.json
    fs.writeFileSync(
      path.join(dir, "opentrope.json"),
      JSON.stringify(
        {
          providers: {
            "legacy-env-gw": {
              protocol: "openai-compatible",
              baseURL: "https://relay.example.com/v1",
              apiKey: "sk-legacy-plaintext-env-123456",
            },
          },
        },
        null,
        2,
      ),
      "utf-8",
    )
    fs.writeFileSync(
      path.join(configDir, "opentrope.json"),
      JSON.stringify(
        {
          providers: {
            "legacy-cred-gw": {
              protocol: "openai-compatible",
              baseURL: "https://cred.example.com/v1",
              apiKey: "sk-legacy-plaintext-cred-987654",
            },
          },
        },
        null,
        2,
      ),
      "utf-8",
    )

    // 1. Standalone router: migrate project key to {env:...}
    const server = await startTestServer()
    const client = createOpenTropeClient({ baseUrl: server.url, defaultDir: dir })

    const before = await client.getConfigProviders({ dir })
    expect(before.plaintextKeyProviders?.map((p) => p.id).sort()).toEqual(["legacy-cred-gw", "legacy-env-gw"])

    const envMigrated = await client.migrateConfigProviderKeys({
      dir,
      scope: "project",
      providerId: "legacy-env-gw",
      mode: "env",
    })
    expect(envMigrated.ok).toBe(true)
    expect(envMigrated.migrated).toHaveLength(1)
    expect(envMigrated.migrated[0]).toMatchObject({
      id: "legacy-env-gw",
      scope: "project",
      mode: "env",
      envVarName: "LEGACY_ENV_GW_API_KEY",
    })
    const updatedProjJson = JSON.parse(fs.readFileSync(path.join(dir, "opentrope.json"), "utf-8")) as {
      providers: Record<string, { apiKey?: string }>
    }
    expect(updatedProjJson.providers["legacy-env-gw"]?.apiKey).toBe("{env:LEGACY_ENV_GW_API_KEY}")

    // 2. Full ServerFetch router with live Credential.Service: migrate global key into credential store
    const credMigrationRes = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const handler = yield* ServerFetch.make({
            app: { version: "0.1.0-alpha.3" },
            database: { path: ":memory:" },
            config: { project: false, directory: configDir },
            models: { fetch: false },
            fs: { filewatcher: false },
          })
          return yield* Effect.promise(() =>
            handler(
              new Request(`http://opentrope.local${OPENTROPE_ENDPOINTS.configProvidersMigrate}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  dir,
                  scope: "global",
                  providerId: "legacy-cred-gw",
                  mode: "credential",
                }),
              }),
            ),
          )
        }),
      ),
    )
    expect(credMigrationRes.status).toBe(200)
    const credBody = (await credMigrationRes.json()) as {
      ok: boolean
      migrated: Array<{ id: string; scope: string; mode: string; migratedValue?: string }>
      providers: { plaintextKeyProviders?: unknown[] }
    }
    expect(credBody.ok).toBe(true)
    expect(credBody.migrated).toHaveLength(1)
    expect(credBody.migrated[0]?.id).toBe("legacy-cred-gw")
    expect(credBody.migrated[0]?.mode).toBe("credential")
    // When Credential.Service persisted the secret, migratedValue is NOT echoed back in the HTTP payload
    expect(credBody.migrated[0]?.migratedValue).toBeUndefined()
    expect(credBody.providers.plaintextKeyProviders ?? []).toHaveLength(0)

    const updatedGlobalJson = JSON.parse(fs.readFileSync(path.join(configDir, "opentrope.json"), "utf-8")) as {
      providers: Record<string, { apiKey?: string }>
    }
    expect(updatedGlobalJson.providers["legacy-cred-gw"]?.apiKey).toBeUndefined()
  })
})
