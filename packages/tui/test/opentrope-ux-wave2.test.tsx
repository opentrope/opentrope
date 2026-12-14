/** @jsxImportSource @opentui/solid */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { InputRenderable, RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { afterEach, describe, expect, test } from "bun:test"
import { createRoot, onMount } from "solid-js"
import type { Plugin } from "@opencode/plugin/tui"
import { OPENTROPE_ENDPOINTS } from "@opencode/core/opentrope/contract"
import { CommandPaletteDialog } from "../src/component/command-palette"
import { DialogConfig, settings } from "../src/component/dialog-config"
import { DialogModel } from "../src/component/dialog-model"
import { DialogUsage } from "../src/component/usage"
import { ConfigProvider, resolve, type Info, type Interface } from "../src/config"
import { TuiKeybind } from "../src/config/keybind"
import { ArgsProvider } from "../src/context/args"
import { ClientContext, ClientProvider, useClient } from "../src/context/client"
import { DataProvider, useData } from "../src/context/data"
import { Keymap } from "../src/context/keymap"
import { LocalProvider, useLocal } from "../src/context/local"
import { LocationProvider } from "../src/context/location"
import { PermissionProvider } from "../src/context/permission"
import { RouteProvider } from "../src/context/route"
import { ThemeProvider } from "../src/context/theme"
import { PromptFooter } from "../src/feature-plugins/prompt/footer"
import OpenTropeStory, { createStoryRuntime, StoryRuntimeConnector } from "../src/feature-plugins/story"
import { DialogOpenTropeConfig } from "../src/feature-plugins/story/dialog-opentrope-config"
import { DialogOpenTropeStatus } from "../src/feature-plugins/story/dialog-opentrope-status"
import { OPENTROPE_HIDDEN_COMMANDS } from "../src/feature-plugins/story/hidden-commands"
import {
  setGlobalStoryModeOverrideValue,
  setStorySyncState,
  setTuiLocaleExplicit,
} from "../src/feature-plugins/story/state"
import { DialogProvider, useDialog } from "../src/ui/dialog"
import { ToastProvider } from "../src/ui/toast"
import { createAppFixture } from "./fixture/app"
import { emptyThemeSource, tmpdir } from "./fixture/fixture"
import { agent, model, renderLocal, session } from "./fixture/local"
import { createApi, createEventStream, createFetch, directory, json } from "./fixture/tui-client"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

const tempDirs: string[] = []
const servers: Array<{ stop: (closeActiveConnections?: boolean) => void }> = []

afterEach(() => {
  setGlobalStoryModeOverrideValue(false)
  setTuiLocaleExplicit(false)
  setStorySyncState("idle", null)
  while (servers.length > 0) {
    servers.pop()!.stop(true)
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeTempStoryDir(marker: "settings" | "statedb" = "settings"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-ux-wave2-"))
  tempDirs.push(dir)
  if (marker === "settings") {
    fs.mkdirSync(path.join(dir, "设定"), { recursive: true })
  } else {
    fs.mkdirSync(path.join(dir, "追踪"), { recursive: true })
    fs.writeFileSync(path.join(dir, "追踪", "state.db"), "")
  }
  return dir
}

describe("OpenTrope UX Wave 2 — Providers Hub, Slot Precedence, Unified Modes, Hidden Commands, /status & i18n", () => {
  test("Bug #10 & #11 & <leader>q: OpenTrope keybinds are customizable, <leader>q has no app.exit conflict, model.dialog.usage removed", () => {
    expect(TuiKeybind.Definitions["app.exit"].default).toBe("ctrl+c,ctrl+d")
    expect(TuiKeybind.Definitions["session.queued_prompts"].default).toBe("<leader>q")
    expect("model.dialog.usage" in TuiKeybind.Definitions).toBe(false)

    const resolved = resolve(
      {
        keybinds: {
          "opentrope.workbench.open": "ctrl+alt+v",
          "opentrope.config.open": "ctrl+alt+h",
          "opentrope.mode.plan": "ctrl+alt+1",
        },
      },
      { terminalSuspend: true },
    )
    expect(resolved.keybinds.get("opentrope.workbench.open")).toMatchObject([{ key: "ctrl+alt+v" }])
    expect(resolved.keybinds.get("opentrope.config.open")).toMatchObject([{ key: "ctrl+alt+h" }])
    expect(resolved.keybinds.get("opentrope.mode.plan")).toMatchObject([{ key: "ctrl+alt+1" }])
    expect(resolved.keybinds.get("opentrope.studio.open")).toMatchObject([{ key: "<leader>k" }])
    expect(resolved.keybinds.get("opentrope.sidebar.toggle")).toMatchObject([{ key: "<leader>j" }])
    expect(resolved.keybinds.get("opentrope.mode.picker")).toMatchObject([{ key: "<leader>d" }])
  })

  test("Story workspace Shift+Tab cycles ONLY plan/write/tavern while /agents list still includes build", async () => {
    const storyDir = makeTempStoryDir("settings")
    await using setup = await renderLocal({
      agents: [agent("write"), agent("plan"), agent("tavern"), agent("build")],
      fetch: (url) => {
        if (url.pathname === "/api/location") return json({ data: { directory: storyDir } })
      },
    })
    setup.location.set({ directory: storyDir })
    await setup.data.location.sync({ directory: storyDir })

    // `/agents` DialogAgent reads `local.agent.list()` and MUST still see `build`
    expect(setup.local.agent.list().map((item) => item.id)).toContain("build")

    // Shift+Tab (`local.agent.move`) cycles only plan/write/tavern and skips build
    const visited: string[] = [setup.local.agent.current()!.id]
    for (let i = 0; i < 4; i++) {
      setup.local.agent.move(1)
      visited.push(setup.local.agent.current()!.id)
    }
    expect(visited).not.toContain("build")
    expect(new Set(visited)).toEqual(new Set(["write", "plan", "tavern"]))

    // Selecting build explicitly via `/agents` still works
    setup.local.agent.set("build")
    expect(setup.local.agent.current()?.id).toBe("build")
    // Pressing Shift+Tab from build jumps back into story modes
    setup.local.agent.move(1)
    expect(setup.local.agent.current()?.id).not.toBe("build")
  })

  test("Bugs #1, #2, #3, #4: unified setStoryMode & StoryRuntimeConnector sync Home/Session, Shift+Tab, Workbench ModeTabBar, and plan->plan overlay", async () => {
    const storyDir = makeTempStoryDir("statedb")
    const modePosts: Array<{ readonly mode: string }> = []
    let serverMode: "plan" | "write" | "tavern" = "write"
    const srv = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (req.method === "POST" && url.pathname === OPENTROPE_ENDPOINTS.mode) {
          const body = (await req.json()) as { mode: "plan" | "write" | "tavern" }
          const prev = serverMode
          serverMode = body.mode
          modePosts.push(body)
          return Response.json({ ok: true, dir: storyDir, previousMode: prev, mode: body.mode, updatedAt: new Date().toISOString() })
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.state) {
          return Response.json({
            dir: storyDir,
            initialized: true,
            mode: serverMode,
            activeBranchId: "main",
            activeBranchName: "main",
            headSnapshotId: null,
            variables: {},
            patchFromParent: [],
            summaries: [],
            recalledSummaryText: "",
            updatedAt: new Date().toISOString(),
          })
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.switches) {
          return Response.json({
            dir: storyDir,
            activeOverlayMode: serverMode,
            preset: { id: "p", name: "P", prompts: [], regexScripts: [] },
            overlay: {
              presetId: "p",
              presetName: "P",
              plan: { mode: "plan", promptOverrides: {}, regexOverrides: {} },
              write: { mode: "write", promptOverrides: {}, regexOverrides: {} },
              tavern: { mode: "tavern", promptOverrides: {}, regexOverrides: {} },
            },
            worldbookGroups: [],
            worldbookOverrides: {},
            greetings: [],
            selectedGreetingIndex: 0,
            updatedAt: new Date().toISOString(),
          })
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.outline) {
          return Response.json({ dir: storyDir, roots: [], summary: { rootDir: storyDir, isStoryProject: true, settingsCount: 0, characterCount: 0, factionCount: 0, worldCount: 0, styleCount: 0, outlineCount: 0, volumeCount: 0, chapterOutlineCount: 0, chapterCount: 0, totalChapterChars: 0 }, updatedAt: new Date().toISOString() })
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.branches) {
          return Response.json({ dir: storyDir, activeBranchId: "main", branches: [], floors: [], chapterSnapshots: [], updatedAt: new Date().toISOString() })
        }
        if (req.method === "GET" && url.pathname === OPENTROPE_ENDPOINTS.events) {
          return new Response("event: opentrope.connected\ndata: {\"type\":\"opentrope.connected\",\"dir\":\"\"}\n\n", {
            headers: { "Content-Type": "text/event-stream" },
          })
        }
        return Response.json({})
      },
    })
    servers.push(srv)

    const pluginCtx = {
      options: {},
      location: { directory: storyDir },
      data: { location: { default: () => ({ directory: storyDir }) } },
      theme: {},
      ui: {
        toast: { show: () => {} },
        model: { current: () => undefined },
        panel: { open: () => false, close: () => {}, current: () => undefined },
        slot: () => () => {},
      },
      keymap: { layer: () => {} },
    } as unknown as Plugin.Context

    let disposeRuntime!: () => void
    const runtime = createRoot((dispose) => {
      disposeRuntime = dispose
      return createStoryRuntime(pluginCtx, {
        getConnection: () => ({ baseUrl: `http://127.0.0.1:${srv.port}` }),
      })
    })

    const events = createEventStream()
    const calls = createFetch((url) => {
      if (url.pathname === "/api/agent") {
        return json({ location: { directory: storyDir }, data: [agent("write"), agent("plan"), agent("tavern"), agent("build")] })
      }
      if (url.pathname === "/api/model") {
        return json({ location: { directory: storyDir }, data: [model("m1")] })
      }
    }, events)

    let localRef: ReturnType<typeof useLocal> | undefined
    let dataRef: ReturnType<typeof useData> | undefined
    function Probe() {
      localRef = useLocal()
      dataRef = useData()
      return <StoryRuntimeConnector context={pluginCtx} runtime={runtime} />
    }

    await using temporary = await tmpdir()
    const app = await testRender(
      () => (
        <TestTuiContexts directory={storyDir} paths={{ state: temporary.path, home: temporary.path }}>
          <ArgsProvider>
            <ConfigProvider config={createTuiResolvedConfig()}>
              <Keymap.Provider>
                <ThemeProvider mode="dark" source={emptyThemeSource}>
                  <ToastProvider>
                    <RouteProvider>
                      <ClientProvider api={createApi(calls.fetch)} url={`http://127.0.0.1:${srv.port}`}>
                        <PermissionProvider>
                          <DataProvider directory={storyDir}>
                            <LocationProvider>
                              <LocalProvider>
                                <Probe />
                              </LocalProvider>
                            </LocationProvider>
                          </DataProvider>
                        </PermissionProvider>
                      </ClientProvider>
                    </RouteProvider>
                  </ToastProvider>
                </ThemeProvider>
              </Keymap.Provider>
            </ConfigProvider>
          </ArgsProvider>
        </TestTuiContexts>
      ),
      { width: 80, height: 10 },
    )

    try {
      const mountDeadline = Date.now() + 2000
      while ((!dataRef || !localRef) && Date.now() < mountDeadline) {
        await Bun.sleep(5)
      }
      await dataRef!.location.sync({ directory: storyDir })
      await runtime.refreshWorkspace(storyDir)
      await app.renderOnce()
      const deadline = Date.now() + 3000
      while (localRef!.agent.list().length === 0 && Date.now() < deadline) {
        await Bun.sleep(10)
      }

      // Bug #1 & #2 & #4: Clicking StoryWorkbench ModeTabBar (`bundle.mode.setMode("plan")`) on Home screen
      // updates local.agent to "plan", maps overlay to "plan" (NOT "write"), and syncs POST /mode!
      runtime.bundle.mode.setMode("plan")
      await app.renderOnce()
      expect(localRef!.agent.current()?.id).toBe("plan")
      expect(runtime.bundle.switches?.activeOverlayMode()).toBe("plan")
      const waitPost1 = Date.now() + 2000
      while (!modePosts.some((p) => p.mode === "plan") && Date.now() < waitPost1) await Bun.sleep(10)
      expect(modePosts.some((p) => p.mode === "plan")).toBe(true)

      // Bug #3: Switching agent via Shift+Tab / `/agents` (`local.agent.set("tavern")`)
      // automatically triggers POST /mode and updates overlay to "tavern"!
      localRef!.agent.set("tavern")
      await app.renderOnce()
      const waitPost2 = Date.now() + 2000
      while (!modePosts.some((p) => p.mode === "tavern") && Date.now() < waitPost2) await Bun.sleep(10)
      expect(runtime.bundle.mode.mode()).toBe("tavern")
      expect(runtime.bundle.switches?.activeOverlayMode()).toBe("tavern")
      expect(modePosts.some((p) => p.mode === "tavern")).toBe(true)
    } finally {
      app.renderer.destroy()
      disposeRuntime()
    }
  })

  test("Bug #6: /workbench outside a session shows a helpful toast instead of silently failing", async () => {
    const toasts: Array<{ readonly message: string }> = []
    const commands: Array<{ readonly id: string; readonly run: (input?: string) => unknown }> = []
    const ctx = {
      options: {},
      location: { directory: "/tmp/story" },
      data: { location: { default: () => ({ directory: "/tmp/story" }) } },
      theme: {},
      ui: {
        toast: { show: (t: { message: string }) => toasts.push(t) },
        model: { current: () => undefined },
        panel: { open: () => false, close: () => {}, current: () => undefined },
        slot: () => () => {},
        dialog: { show: () => {}, set: () => {}, clear: () => {} },
      },
      keymap: {
        layer: (factory: () => { readonly commands?: typeof commands }) => {
          if (factory().commands) commands.push(...factory().commands!)
        },
      },
    } as unknown as Plugin.Context

    const cleanup = await OpenTropeStory.setup(ctx)
    try {
      const wb = commands.find((c) => c.id === "opentrope.workbench.open")
      expect(wb).toBeDefined()
      wb!.run("outline")
      expect(toasts.some((t) => t.message.includes("Open or start a session first"))).toBe(true)
    } finally {
      if (typeof cleanup === "function") await cleanup()
    }
  })

  test("Deliverable 2: Slot vs /models precedence — explicitOverride sticks while non-overridden sessions follow updated slot defaults", async () => {
    let writeSlotModel = "first"
    await using setup = await renderLocal({
      models: [model("first"), model("second"), model("third")],
      agents: [
        agent("write", { providerID: "provider", id: "first" }),
        agent("plan", { providerID: "provider", id: "second" }),
      ],
      sessions: [session("ses_story", { providerID: "provider", id: "first" }, "write")],
      fetch: (url) => {
        if (url.pathname === "/api/agent") {
          return json({
            location: { directory },
            data: [
              agent("write", { providerID: "provider", id: writeSlotModel }),
              agent("plan", { providerID: "provider", id: "second" }),
            ],
          })
        }
      },
    })

    await setup.data.session.sync("ses_story")
    setup.route.navigate({ type: "session", sessionID: "ses_story" })
    expect(setup.local.model.current()?.modelID).toBe("first")
    expect(setup.local.model.isExplicitOverride()).toBe(false)

    // Changing main slot updates agent("write").model -> session WITHOUT explicitOverride immediately follows!
    writeSlotModel = "second"
    setup.data.location.agent.invalidate({ directory })
    await setup.data.location.agent.sync({ directory })
    expect(setup.local.model.current()?.modelID).toBe("second")

    // Setting explicit override ("This session only") keeps manual override even when slot changes again!
    setup.local.model.set({ providerID: "provider", modelID: "third" }, { recent: true, explicit: true })
    expect(setup.local.model.isExplicitOverride()).toBe(true)
    expect(setup.local.model.current()?.modelID).toBe("third")

    writeSlotModel = "first"
    setup.data.location.agent.invalidate({ directory })
    await setup.data.location.agent.sync({ directory })
    expect(setup.local.model.current()?.modelID).toBe("third")

    // Clearing explicit override ("Save as main slot") returns to following the slot default!
    setup.local.model.clearExplicitOverride("write")
    expect(setup.local.model.isExplicitOverride()).toBe(false)
    expect(setup.local.model.current()?.modelID).toBe("first")
  })

  test("Deliverable 2: DialogModel in write/plan/tavern mode prompts 2-option choice (This session only vs Save as slot)", async () => {
    const slotUpdates: Array<Record<string, unknown>> = []
    await using setup = await renderLocal({
      models: [model("glm-5"), model("gemini-pro")],
      agents: [agent("write", { providerID: "provider", id: "glm-5" })],
      fetch: (url, init) => {
        if (url.pathname === OPENTROPE_ENDPOINTS.configSlots && init?.method === "PUT") {
          return (async () => {
            slotUpdates.push(JSON.parse(String(init.body)))
            return Response.json({
              dir: directory,
              globalPath: "",
              projectPath: "",
              globalSlots: { main: "provider/gemini-pro" },
              projectSlots: {},
              effectiveSlots: { main: "provider/gemini-pro" },
              preview: [],
            })
          })()
        }
      },
    })

    setup.dialog.replace(() => <DialogModel />)
    await setup.renderOnce()
    // Select first model -> opens 2-option scope dialog
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("This session only")
    expect(frame).toContain("Save as main slot")
  })

  test("Deliverable 1 & Bug #9: Providers & Models Hub shows unified integrations + gateways, plaintext migration prompt, real slot model picker, and preserves zh locale", async () => {
    let migratedMode: string | undefined
    const srv = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === OPENTROPE_ENDPOINTS.configProviders) {
          return Response.json({
            dir: directory,
            globalPath: "/tmp/opentrope.jsonc",
            projectPath: "/tmp/proj/opentrope.json",
            providers: [
              {
                id: "my-relay",
                scope: "global",
                protocol: "openai-compatible",
                baseURL: "https://relay.example.com/v1",
                hasApiKey: true,
                hasPlaintextKey: true,
                apiKeyHint: "sk-1…9999",
                models: [{ id: "glm-5" }],
              },
            ],
            templates: [
              {
                id: "deepseek",
                name: "DeepSeek",
                description: "Duplicate template that must NOT appear in Hub",
                protocol: "openai-compatible",
                defaultBaseURL: "https://api.deepseek.com",
                env: ["DEEPSEEK_API_KEY"],
                models: [],
              },
            ],
            plaintextKeyProviders: [{ id: "my-relay", scope: "global", apiKeyHint: "sk-1…9999" }],
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configProvidersMigrate && req.method === "POST") {
          const body = (await req.json()) as { mode: string }
          migratedMode = body.mode
          return Response.json({
            ok: true,
            migrated: [{ id: "my-relay", scope: "global", mode: body.mode }],
            providers: { dir: directory, globalPath: "", projectPath: "", providers: [], templates: [] },
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configSlots) {
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            globalSlots: { main: "deepseek/deepseek-chat" },
            projectSlots: {},
            effectiveSlots: { main: "deepseek/deepseek-chat" },
            preview: [
              { agentId: "write", role: "primary", requestedSlot: "main", resolvedFrom: "main", modelKey: "deepseek/deepseek-chat" },
            ],
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configPresetBindings) {
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            bindings: [
              {
                scope: "project",
                index: 0,
                binding: { provider_id: "deepseek", model_glob: "*", preset: "古风.preset.json", enabled: true },
              },
            ],
            availablePresets: [],
          })
        }
        return Response.json({})
      },
    })
    servers.push(srv)

    const events = createEventStream()
    const calls = createFetch((url) => {
      if (url.pathname === "/api/integration") {
        return json({
          location: { directory },
          data: [
            {
              id: "deepseek",
              name: "DeepSeek",
              methods: [{ type: "key" }],
              connections: [{ type: "credential", id: "cred_ds", label: "DeepSeek Key", active: true }],
            },
          ],
        })
      }
      if (url.pathname === "/api/provider") {
        return json({
          location: { directory },
          data: [{ id: "deepseek", integrationID: "deepseek", name: "DeepSeek", activation: "enabled", package: "deepseek" }],
        })
      }
      if (url.pathname === "/api/model") {
        return json({
          location: { directory },
          data: [{ ...model("deepseek-chat"), providerID: "deepseek", name: "DeepSeek Chat" }],
        })
      }
      if (url.pathname === "/api/agent") {
        return json({ location: { directory }, data: [agent("write", { providerID: "deepseek", id: "deepseek-chat" })] })
      }
    }, events)

    function HubFixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => <DialogOpenTropeConfig initialTab="providers" dir={directory} locale="zh" />)
      })
      return null
    }

    await using temporary = await tmpdir()
    const app = await testRender(
      () => (
        <TestTuiContexts directory={directory} paths={{ state: temporary.path, home: temporary.path }}>
          <ArgsProvider>
            <ConfigProvider config={resolve({ locale: "zh" }, { terminalSuspend: true })}>
              <Keymap.Provider>
                <ThemeProvider mode="dark" source={emptyThemeSource}>
                  <ToastProvider>
                    <RouteProvider>
                      <ClientProvider api={createApi(calls.fetch)} url={`http://127.0.0.1:${srv.port}`}>
                        <PermissionProvider>
                          <DataProvider directory={directory}>
                            <LocationProvider>
                              <LocalProvider>
                                <DialogProvider>
                                  <HubFixture />
                                </DialogProvider>
                              </LocalProvider>
                            </LocationProvider>
                          </DataProvider>
                        </PermissionProvider>
                      </ClientProvider>
                    </RouteProvider>
                  </ToastProvider>
                </ThemeProvider>
              </Keymap.Provider>
            </ConfigProvider>
          </ArgsProvider>
        </TestTuiContexts>
      ),
      { width: 110, height: 36, kittyKeyboard: true },
    )

    try {
      const deadline = Date.now() + 3000
      while (Date.now() < deadline) {
        await app.renderOnce()
        const f = app.captureCharFrame()
        if (f.includes("my-relay") && f.includes("已登录集成渠道")) break
        await Bun.sleep(15)
      }
      const providersFrame = app.captureCharFrame()
      expect(providersFrame).toContain("渠道与模型中心")
      expect(providersFrame).toContain("安全提示")
      expect(providersFrame).toContain("已登录集成渠道")
      expect(providersFrame).toContain("自定义网关")
      expect(providersFrame).toContain("my-relay")
      expect(providersFrame).not.toContain("快捷模板")
      expect(providersFrame).not.toContain("Quick Templates")

      // Trigger plaintext key migration dialog -> select first option ("credential") -> reopen preserves zh locale!
      app.mockInput.pressEnter()
      await app.renderOnce()
      expect(app.captureCharFrame()).toContain("迁移旧版明文 API 密钥")
      app.mockInput.pressEnter()
      const migrateDeadline = Date.now() + 2000
      while (!migratedMode && Date.now() < migrateDeadline) {
        await Bun.sleep(15)
      }
      expect(migratedMode).toBe("credential")
      await app.renderOnce()
      // Bug #9: locale="zh" preserved after reopen!
      expect(app.captureCharFrame()).toContain("渠道与模型中心")

      // Switch to Slots tab via ctrl+2 -> shows "当前会话实际使用模型" and real model picker
      app.mockInput.pressKey("2", { ctrl: true })
      await app.renderOnce()
      const slotsFrame = app.captureCharFrame()
      expect(slotsFrame).toContain("当前会话实际使用模型")
      expect(slotsFrame).toContain("deepseek/deepseek-chat")
      expect(slotsFrame).toContain("古风.preset.json")
    } finally {
      app.renderer.destroy()
    }
  })

  test("Deliverable 4 & 5: Hidden upstream commands respect show_advanced_commands, Chinese palette/settings translations work, and Language stops mirroring to opentrope.locale", async () => {
    let current: Info = { locale: "zh", show_advanced_commands: false, experimental: { "new-designs": false } }
    const service: Interface = {
      get: async () => current,
      update: async (mutate) => {
        const draft = structuredClone(current)
        mutate(draft)
        current = draft
        return current
      },
    }

    function PaletteFixture() {
      const dialog = useDialog()
      Keymap.createLayer(() => ({
        mode: "global",
        commands: [
          { id: "session.new", title: "New session", group: "Session", palette: true, run() {} },
          { id: "model.list", title: "Switch model", group: "Agent", palette: true, run() {} },
          { id: "mcp.list", title: "MCP servers", group: "Agent", palette: true, run() {} },
          { id: "usage.show", title: "View usage", group: "Agent", palette: true, run() {} },
          { id: "server.pair", title: "Pair device", group: "System", palette: true, run() {} },
        ],
      }))
      onMount(() => dialog.replace(() => <CommandPaletteDialog />))
      return null
    }

    const hiddenApp = await testRender(
      () => (
        <TestTuiContexts>
          <ConfigProvider config={resolve(current, { terminalSuspend: true })} service={service}>
            <Keymap.Provider>
              <ThemeProvider mode="dark" source={emptyThemeSource}>
                <ToastProvider>
                  <DialogProvider>
                    <PaletteFixture />
                  </DialogProvider>
                </ToastProvider>
              </ThemeProvider>
            </Keymap.Provider>
          </ConfigProvider>
        </TestTuiContexts>
      ),
      { width: 90, height: 24, kittyKeyboard: true },
    )

    try {
      await hiddenApp.renderOnce()
      const frame = hiddenApp.captureCharFrame()
      expect(frame).toContain("新建会话")
      expect(frame).toContain("切换模型")
      // Hidden upstream commands must NOT appear when show_advanced_commands is false
      expect(frame).not.toContain("MCP")
      expect(frame).not.toContain("用量限额")
      expect(frame).not.toContain("配对网页端")
      expect(OPENTROPE_HIDDEN_COMMANDS.has("mcp.list")).toBe(true)
      expect(OPENTROPE_HIDDEN_COMMANDS.has("usage.show")).toBe(true)
      expect(OPENTROPE_HIDDEN_COMMANDS.has("server.pair")).toBe(true)
      expect(OPENTROPE_HIDDEN_COMMANDS.has("session.move")).toBe(true)
      expect(OPENTROPE_HIDDEN_COMMANDS.has("session.terminal")).toBe(true)
      expect(OPENTROPE_HIDDEN_COMMANDS.has("app.console")).toBe(true)
      expect(OPENTROPE_HIDDEN_COMMANDS.has("app.toggle.file_context")).toBe(true)
    } finally {
      hiddenApp.renderer.destroy()
    }

    // With show_advanced_commands = true, hidden commands reappear cleanly!
    const advancedApp = await testRender(
      () => (
        <TestTuiContexts>
          <ConfigProvider config={resolve({ ...current, show_advanced_commands: true }, { terminalSuspend: true })} service={service}>
            <Keymap.Provider>
              <ThemeProvider mode="dark" source={emptyThemeSource}>
                <ToastProvider>
                  <DialogProvider>
                    <PaletteFixture />
                  </DialogProvider>
                </ToastProvider>
              </ThemeProvider>
            </Keymap.Provider>
          </ConfigProvider>
        </TestTuiContexts>
      ),
      { width: 90, height: 32, kittyKeyboard: true },
    )

    try {
      await advancedApp.renderOnce()
      const frame = advancedApp.captureCharFrame()
      expect(frame).toContain("管理 MCP 服务")
      expect(frame).toContain("查看用量限额")
    } finally {
      advancedApp.renderer.destroy()
    }

    // Verify Settings rows include Settlement and Show advanced commands, and Bug #8 dispatches opentrope.config.open
    expect(settings.some((s) => s.path.join(".") === "opentrope.settlement")).toBe(true)
    expect(settings.some((s) => s.path.join(".") === "show_advanced_commands")).toBe(true)

    const dispatched: string[] = []
    let settingsPutCount = 0
    const settingsSrv = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === OPENTROPE_ENDPOINTS.configSettings) {
          if (req.method === "PUT") settingsPutCount += 1
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            globalSettings: {},
            projectSettings: {},
            effective: { build_preset: "off", locale: "en", settlement: "auto", experimental: { subscription_logins: false } },
          })
        }
        return Response.json({})
      },
    })
    servers.push(settingsSrv)

    const mockClient = {
      url: `http://127.0.0.1:${settingsSrv.port}`,
      headers: {},
      connection: { status: () => "connected" as const },
    } as unknown as ReturnType<typeof useClient>

    function SettingsFixture(props: { readonly currentSetting: string }) {
      const dialog = useDialog()
      Keymap.createLayer(() => ({
        mode: "global",
        commands: [
          {
            id: "opentrope.config.open",
            title: "Hub",
            group: "OpenTrope",
            run: () => {
              dispatched.push("opentrope.config.open")
            },
          },
          {
            id: "opentrope.studio.open",
            title: "Studio",
            group: "OpenTrope",
            run: () => {
              dispatched.push("opentrope.studio.open")
            },
          },
        ],
      }))
      onMount(() => dialog.replace(() => <DialogConfig current={props.currentSetting} />))
      return null
    }

    const configApp = await testRender(
      () => (
        <TestTuiContexts>
          <ClientContext.Provider value={mockClient}>
            <ConfigProvider config={resolve(current, { terminalSuspend: true })} service={service}>
              <Keymap.Provider>
                <ThemeProvider mode="dark" source={emptyThemeSource}>
                  <ToastProvider>
                    <DialogProvider>
                      <SettingsFixture currentSetting="opentrope.config_hub" />
                    </DialogProvider>
                  </ToastProvider>
                </ThemeProvider>
              </Keymap.Provider>
            </ConfigProvider>
          </ClientContext.Provider>
        </TestTuiContexts>
      ),
      { width: 100, height: 60, kittyKeyboard: true },
    )

    try {
      await configApp.renderOnce()
      // Pressing Enter while `current="opentrope.config_hub"` dispatches `opentrope.config.open` (Bug #8!)
      configApp.mockInput.pressEnter()
      await configApp.renderOnce()
      expect(dispatched).toEqual(["opentrope.config.open"])

      // Filter Settings for "opentrope" to verify localized OpenTrope rows in viewport
      configApp.renderer.start()
      await configApp.waitFor(() => configApp.renderer.currentFocusedRenderable instanceof InputRenderable)
      await configApp.mockInput.typeText("opentrope")
      await configApp.waitForFrame((frame) => frame.includes("渠道与模型中心"))
      const frame = configApp.captureCharFrame()
      expect(frame).toContain("渠道与模型中心")
      expect(frame).toContain("变量结算模式")
      expect(frame).toContain("显示高级命令")
    } finally {
      configApp.renderer.destroy()
    }

    // Switching Language in Settings writes ONLY TUI `locale` (must NOT PUT opentrope.locale!)
    const langApp = await testRender(
      () => (
        <TestTuiContexts>
          <ClientContext.Provider value={mockClient}>
            <ConfigProvider config={resolve({ locale: "en", experimental: { "new-designs": false } }, { terminalSuspend: true })} service={service}>
              <Keymap.Provider>
                <ThemeProvider mode="dark" source={emptyThemeSource}>
                  <ToastProvider>
                    <DialogProvider>
                      <SettingsFixture currentSetting="locale" />
                    </DialogProvider>
                  </ToastProvider>
                </ThemeProvider>
              </Keymap.Provider>
            </ConfigProvider>
          </ClientContext.Provider>
        </TestTuiContexts>
      ),
      { width: 100, height: 26, kittyKeyboard: true },
    )

    try {
      await langApp.renderOnce()
      langApp.mockInput.pressEnter()
      await Bun.sleep(40)
      expect(current.locale).toBe("zh")
      expect(settingsPutCount).toBe(0)
    } finally {
      langApp.renderer.destroy()
    }
  })

  test("Bug #12 & #13: OpenTrope /status shows mode, slots, effective model, preset binding, sync & settlement, MCP; DialogUsage & PromptFooter clean of OpenCode branding", async () => {
    setStorySyncState("connected", null)
    const srv = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === OPENTROPE_ENDPOINTS.configSlots) {
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            globalSlots: { main: "deepseek/deepseek-chat", planner: "google/gemini-pro", logistics: "google/gemini-flash" },
            projectSlots: {},
            effectiveSlots: { main: "deepseek/deepseek-chat", planner: "google/gemini-pro", logistics: "google/gemini-flash" },
            preview: [],
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configPresetBindings) {
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            bindings: [
              {
                scope: "project",
                index: 0,
                binding: { provider_id: "deepseek", model_glob: "*", preset: "仙侠主笔.preset.json", enabled: true },
              },
            ],
            availablePresets: [],
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configSettings) {
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            globalSettings: {},
            projectSettings: {},
            effective: { build_preset: "off", locale: "zh", settlement: "inline-only", experimental: { subscription_logins: false } },
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.state) {
          return Response.json({
            dir: directory,
            initialized: true,
            mode: "write",
            activeBranchId: "main",
            activeBranchName: "main",
            headSnapshotId: null,
            activePreset: { presetId: "xianxia", presetName: "仙侠主笔" },
            variables: {},
            patchFromParent: [],
            summaries: [],
            recalledSummaryText: "",
            settlement: "inline-only",
            updatedAt: new Date().toISOString(),
          })
        }
        return Response.json({})
      },
    })
    servers.push(srv)

    const events = createEventStream()
    const calls = createFetch((url) => {
      if (url.pathname === "/api/agent") return json({ location: { directory }, data: [agent("write", { providerID: "deepseek", id: "deepseek-chat" })] })
      if (url.pathname === "/api/model") return json({ location: { directory }, data: [{ ...model("deepseek-chat"), providerID: "deepseek" }] })
      if (url.pathname === "/api/mcp") return json({ location: { directory }, data: [{ name: "story-tools", status: { status: "connected" } }] })
      if (url.pathname === "/api/usage/limits") return json({ location: { directory }, data: null })
    }, events)

    await using temporary = await tmpdir()
    const statusApp = await testRender(
      () => (
        <TestTuiContexts directory={directory} paths={{ state: temporary.path, home: temporary.path }}>
          <ArgsProvider>
            <ConfigProvider config={resolve({ locale: "zh" }, { terminalSuspend: true })}>
              <Keymap.Provider>
                <ThemeProvider mode="dark" source={emptyThemeSource}>
                  <ToastProvider>
                    <RouteProvider>
                      <ClientProvider api={createApi(calls.fetch)} url={`http://127.0.0.1:${srv.port}`}>
                        <PermissionProvider>
                          <DataProvider directory={directory}>
                            <LocationProvider>
                              <LocalProvider>
                                <DialogProvider>
                                  <DialogOpenTropeStatus dir={directory} locale="zh" />
                                </DialogProvider>
                              </LocalProvider>
                            </LocationProvider>
                          </DataProvider>
                        </PermissionProvider>
                      </ClientProvider>
                    </RouteProvider>
                  </ToastProvider>
                </ThemeProvider>
              </Keymap.Provider>
            </ConfigProvider>
          </ArgsProvider>
        </TestTuiContexts>
      ),
      { width: 100, height: 28 },
    )

    try {
      const deadline = Date.now() + 3000
      while (Date.now() < deadline) {
        await statusApp.renderOnce()
        const f = statusApp.captureCharFrame()
        if (f.includes("仙侠主笔") && f.includes("inline-only") && f.includes("story-tools")) break
        await Bun.sleep(15)
      }
      const frame = statusApp.captureCharFrame()
      expect(frame).toContain("OpenTrope 运行状态")
      expect(frame).toContain("write（正文落盘）")
      expect(frame).toContain("deepseek/deepseek-chat")
      expect(frame).toContain("google/gemini-pro")
      expect(frame).toContain("google/gemini-flash")
      expect(frame).toContain("仙侠主笔")
      expect(frame).toContain("已连接（实时同步）")
      expect(frame).toContain("inline-only")
      expect(frame).toContain("story-tools")
    } finally {
      statusApp.renderer.destroy()
    }

    // Bug #13: DialogUsage uses OpenTrope wording instead of "OpenCode Console"
    const usageApp = await testRender(
      () => (
        <TestTuiContexts directory={directory} paths={{ state: temporary.path, home: temporary.path }}>
          <ConfigProvider config={resolve({ locale: "en" }, { terminalSuspend: true })}>
            <Keymap.Provider>
              <ThemeProvider mode="dark" source={emptyThemeSource}>
                <ToastProvider>
                  <RouteProvider>
                    <ClientProvider api={createApi(calls.fetch)}>
                      <DataProvider directory={directory}>
                        <LocationProvider>
                          <DialogProvider>
                            <DialogUsage />
                          </DialogProvider>
                        </LocationProvider>
                      </DataProvider>
                    </ClientProvider>
                  </RouteProvider>
                </ToastProvider>
              </ThemeProvider>
            </Keymap.Provider>
          </ConfigProvider>
        </TestTuiContexts>
      ),
      { width: 90, height: 14 },
    )

    try {
      const deadline = Date.now() + 2000
      while (Date.now() < deadline) {
        await usageApp.renderOnce()
        if (usageApp.captureCharFrame().includes("/hub")) break
        await Bun.sleep(15)
      }
      const frame = usageApp.captureCharFrame()
      expect(frame).not.toContain("OpenCode Console")
      expect(frame).toContain("/hub")
    } finally {
      usageApp.renderer.destroy()
    }

    // Bug #13: PromptFooter shows "模式" and "命令" in zh
    const color = RGBA.fromInts(200, 200, 200)
    const footerCtx = {
      location: { directory: "/workspace" },
      theme: { text: { base: color, muted: color } },
      keymap: {
        shortcuts: (id: string) =>
          id === "command.palette.show" ? ["ctrl+p"] : id === "agent.cycle" ? ["shift+tab"] : [],
      },
      client: { rpc: () => ({ get: () => Promise.resolve(null), events: { on: () => () => {} } }) },
      data: {
        on: () => () => {},
        session: { family: () => [], status: () => "idle", get: () => undefined, cost: () => 0, message: { list: () => [] } },
        job: { list: () => [] },
        shell: { list: () => [] },
        location: { model: { list: () => [] } },
      },
    } as unknown as Plugin.Context

    const footerApp = await testRender(
      () => (
        <ConfigProvider config={resolve({ locale: "zh" }, { terminalSuspend: true })}>
          <box width="100%" flexDirection="row" justifyContent="space-between" gap={2}>
            <PromptFooter context={footerCtx} mode="normal" showDetails={true} hints={true} />
          </box>
        </ConfigProvider>
      ),
      { width: 80, height: 1 },
    )
    try {
      await footerApp.renderOnce()
      const frame = footerApp.captureCharFrame()
      expect(frame).toContain("shift+tab 模式")
      expect(frame).toContain("ctrl+p 命令")
    } finally {
      footerApp.renderer.destroy()
    }
  })

  test("command-palette in zh localizes Settings rows injected into search and keeps English search compatibility", async () => {
    const app = await testRender(
      () => {
        function Palette() {
          const dialog = useDialog()
          onMount(() => dialog.replace(() => <CommandPaletteDialog />))
          return null
        }
        return (
          <TestTuiContexts>
            <ConfigProvider config={resolve({ locale: "zh" }, { terminalSuspend: true })}>
              <Keymap.Provider>
                <ThemeProvider mode="dark" source={emptyThemeSource}>
                  <ToastProvider>
                    <DialogProvider>
                      <Palette />
                    </DialogProvider>
                  </ToastProvider>
                </ThemeProvider>
              </Keymap.Provider>
            </ConfigProvider>
          </TestTuiContexts>
        )
      },
      { width: 90, height: 24, kittyKeyboard: true },
    )
    app.renderer.start()

    try {
      await app.waitFor(() => app.renderer.currentFocusedRenderable instanceof InputRenderable)
      await app.mockInput.typeText("settlement")
      await app.waitForFrame((frame) => frame.includes("变量结算模式"))
      expect(app.captureCharFrame()).toContain("设置 · OpenTrope")
    } finally {
      app.renderer.destroy()
    }
  })

  test("Deliverable 1 & 2: ctrl+a in DialogModel dispatches opentrope.config.open; Slots tab opens real DialogSelect model picker and writes PUT /config/slots", async () => {
    const dispatched: string[] = []
    let savedSlotsPayload: Record<string, unknown> | undefined
    const srv = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === OPENTROPE_ENDPOINTS.configProviders) {
          return Response.json({ dir: directory, globalPath: "", projectPath: "", providers: [], templates: [] })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configSlots && req.method === "GET") {
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            globalSlots: { main: "deepseek/deepseek-chat" },
            projectSlots: {},
            effectiveSlots: { main: "deepseek/deepseek-chat" },
            preview: [
              { agentId: "write", role: "primary", requestedSlot: "main", resolvedFrom: "main", modelKey: "deepseek/deepseek-chat" },
            ],
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configSlots && req.method === "PUT") {
          savedSlotsPayload = (await req.json()) as Record<string, unknown>
          return Response.json({
            dir: directory,
            globalPath: "",
            projectPath: "",
            globalSlots: { main: "deepseek/glm-5" },
            projectSlots: {},
            effectiveSlots: { main: "deepseek/glm-5" },
            preview: [
              { agentId: "write", role: "primary", requestedSlot: "main", resolvedFrom: "main", modelKey: "deepseek/glm-5" },
            ],
          })
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.configPresetBindings) {
          return Response.json({ dir: directory, globalPath: "", projectPath: "", bindings: [], availablePresets: [] })
        }
        return Response.json({})
      },
    })
    servers.push(srv)

    const events = createEventStream()
    const calls = createFetch((url) => {
      if (url.pathname === "/api/provider") {
        return json({
          location: { directory },
          data: [{ id: "deepseek", integrationID: "deepseek", name: "DeepSeek", activation: "enabled", package: "deepseek" }],
        })
      }
      if (url.pathname === "/api/model") {
        return json({
          location: { directory },
          data: [
            { ...model("deepseek-chat"), providerID: "deepseek", name: "DeepSeek Chat" },
            { ...model("glm-5"), providerID: "deepseek", name: "GLM-5" },
          ],
        })
      }
      if (url.pathname === "/api/agent") {
        return json({ location: { directory }, data: [agent("write", { providerID: "deepseek", id: "deepseek-chat" })] })
      }
    }, events)

    // Part A: ctrl+a in DialogModel dispatches opentrope.config.open
    await using temporaryA = await tmpdir()
    const appA = await testRender(
      () => {
        function Probe() {
          const dialog = useDialog()
          Keymap.createLayer(() => ({
            mode: "global",
            commands: [
              {
                id: "opentrope.config.open",
                title: "Hub",
                group: "OpenTrope",
                run: () => {
                  dispatched.push("opentrope.config.open")
                },
              },
            ],
          }))
          onMount(() => dialog.replace(() => <DialogModel />))
          return null
        }
        return (
          <TestTuiContexts directory={directory} paths={{ state: temporaryA.path, home: temporaryA.path }}>
            <ArgsProvider>
              <ConfigProvider config={createTuiResolvedConfig()}>
                <Keymap.Provider>
                  <ThemeProvider mode="dark" source={emptyThemeSource}>
                    <ToastProvider>
                      <RouteProvider>
                        <ClientProvider api={createApi(calls.fetch)} url={`http://127.0.0.1:${srv.port}`}>
                          <PermissionProvider>
                            <DataProvider directory={directory}>
                              <LocationProvider>
                                <LocalProvider>
                                  <DialogProvider>
                                    <Probe />
                                  </DialogProvider>
                                </LocalProvider>
                              </LocationProvider>
                            </DataProvider>
                          </PermissionProvider>
                        </ClientProvider>
                      </RouteProvider>
                    </ToastProvider>
                  </ThemeProvider>
                </Keymap.Provider>
              </ConfigProvider>
            </ArgsProvider>
          </TestTuiContexts>
        )
      },
      { width: 90, height: 22, kittyKeyboard: true },
    )
    try {
      const deadlineA = Date.now() + 2000
      while (Date.now() < deadlineA) {
        await appA.renderOnce()
        if (appA.captureCharFrame().includes("Select model")) break
        await Bun.sleep(15)
      }
      appA.mockInput.pressKey("a", { ctrl: true })
      await appA.renderOnce()
      expect(dispatched).toEqual(["opentrope.config.open"])
    } finally {
      appA.renderer.destroy()
    }

    // Part B: Slots tab opens real DialogSelect model picker populated from data.location.model.list
    await using temporaryB = await tmpdir()
    const appB = await testRender(
      () => {
        function SlotsProbe() {
          const dialog = useDialog()
          onMount(() => dialog.replace(() => <DialogOpenTropeConfig initialTab="slots" dir={directory} locale="en" />))
          return null
        }
        return (
          <TestTuiContexts directory={directory} paths={{ state: temporaryB.path, home: temporaryB.path }}>
            <ArgsProvider>
              <ConfigProvider config={createTuiResolvedConfig()}>
                <Keymap.Provider>
                  <ThemeProvider mode="dark" source={emptyThemeSource}>
                    <ToastProvider>
                      <RouteProvider>
                        <ClientProvider api={createApi(calls.fetch)} url={`http://127.0.0.1:${srv.port}`}>
                          <PermissionProvider>
                            <DataProvider directory={directory}>
                              <LocationProvider>
                                <LocalProvider>
                                  <DialogProvider>
                                    <SlotsProbe />
                                  </DialogProvider>
                                </LocalProvider>
                              </LocationProvider>
                            </DataProvider>
                          </PermissionProvider>
                        </ClientProvider>
                      </RouteProvider>
                    </ToastProvider>
                  </ThemeProvider>
                </Keymap.Provider>
              </ConfigProvider>
            </ArgsProvider>
          </TestTuiContexts>
        )
      },
      { width: 110, height: 34, kittyKeyboard: true },
    )
    try {
      const deadlineB = Date.now() + 3000
      while (Date.now() < deadlineB) {
        await appB.renderOnce()
        if (appB.captureCharFrame().includes("Slot · main")) break
        await Bun.sleep(15)
      }
      // Move selection down to "Slot · main" row (rows: Actually used, Active preset binding, Write Scope, Slot · main)
      appB.mockInput.pressArrow("down")
      await appB.renderOnce()
      appB.mockInput.pressArrow("down")
      await appB.renderOnce()
      appB.mockInput.pressArrow("down")
      await appB.renderOnce()
      appB.mockInput.pressEnter()
      await appB.renderOnce()
      const pickerFrame = appB.captureCharFrame()
      expect(pickerFrame).toContain("Choose Model for main slot")
      expect(pickerFrame).toContain("GLM-5")
      expect(pickerFrame).toContain("DeepSeek Chat")

      // Filter to GLM-5 and select it -> writes PUT /config/slots with "deepseek/glm-5"
      await appB.mockInput.typeText("GLM-5")
      await appB.renderOnce()
      appB.mockInput.pressEnter()
      const saveDeadline = Date.now() + 2000
      while (!savedSlotsPayload && Date.now() < saveDeadline) {
        await Bun.sleep(15)
      }
      expect(savedSlotsPayload).toMatchObject({
        models: { main: "deepseek/glm-5" },
      })
    } finally {
      appB.renderer.destroy()
    }
  })

  test("Deliverable 3 & 5: /mode switches directly or opens Mode Picker, and legacy opentrope.locale is respected when TUI locale is unset", async () => {
    const storyDir = makeTempStoryDir("settings")
    const postedModes: string[] = []
    const srv = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === OPENTROPE_ENDPOINTS.mode && req.method === "POST") {
          const body = (await req.json()) as { mode?: string }
          if (body.mode) postedModes.push(body.mode)
          return Response.json({ ok: true, mode: body.mode })
        }
        return Response.json({})
      },
    })
    servers.push(srv)

    let persistedTuiLocale: string | undefined
    const configService: Interface = {
      get: async () => ({}),
      update: async (mutate) => {
        const draft: Info = {}
        mutate(draft)
        persistedTuiLocale = draft.locale
        return draft
      },
    }

    const pluginCtx = {
      options: {},
      location: { directory: storyDir },
      data: { location: { default: () => ({ directory: storyDir }) } },
      theme: {},
      ui: {
        toast: { show: () => {} },
        model: { current: () => undefined },
        panel: { open: () => false, close: () => {}, current: () => undefined },
        slot: () => () => {},
      },
      keymap: { layer: () => {} },
    } as unknown as Plugin.Context

    let disposeRuntime!: () => void
    const runtime = createRoot((dispose) => {
      disposeRuntime = dispose
      return createStoryRuntime(pluginCtx, { getConnection: () => ({ baseUrl: `http://127.0.0.1:${srv.port}` }) })
    })

    const events = createEventStream()
    const calls = createFetch((url) => {
      if (url.pathname === "/api/config") {
        return json([{ type: "document", info: { opentrope: { locale: "zh" } } }])
      }
      if (url.pathname === "/api/agent") {
        return json({ location: { directory: storyDir }, data: [agent("write"), agent("plan"), agent("tavern"), agent("build")] })
      }
    }, events)

    let dataRef: ReturnType<typeof useData> | undefined
    let localRef: ReturnType<typeof useLocal> | undefined
    function Probe() {
      dataRef = useData()
      localRef = useLocal()
      return <StoryRuntimeConnector context={pluginCtx} runtime={runtime} />
    }

    setTuiLocaleExplicit(false)
    await using temporary = await tmpdir()
    const app = await testRender(
      () => (
        <TestTuiContexts directory={storyDir} paths={{ state: temporary.path, home: temporary.path }}>
          <ArgsProvider>
            <ConfigProvider config={resolve({}, { terminalSuspend: true })} service={configService}>
              <Keymap.Provider>
                <ThemeProvider mode="dark" source={emptyThemeSource}>
                  <ToastProvider>
                    <RouteProvider>
                      <ClientProvider api={createApi(calls.fetch)} url={`http://127.0.0.1:${srv.port}`}>
                        <PermissionProvider>
                          <DataProvider directory={storyDir}>
                            <LocationProvider>
                              <LocalProvider>
                                <Probe />
                              </LocalProvider>
                            </LocationProvider>
                          </DataProvider>
                        </PermissionProvider>
                      </ClientProvider>
                    </RouteProvider>
                  </ToastProvider>
                </ThemeProvider>
              </Keymap.Provider>
            </ConfigProvider>
          </ArgsProvider>
        </TestTuiContexts>
      ),
      { width: 80, height: 10 },
    )

    try {
      const deadline = Date.now() + 2000
      while ((!dataRef || !localRef) && Date.now() < deadline) await Bun.sleep(5)
      await dataRef!.location.config.sync({ directory: storyDir })
      await dataRef!.location.agent.sync({ directory: storyDir })
      await app.renderOnce()
      expect(runtime.locale()).toBe("zh")
      expect(persistedTuiLocale).toBe("zh")

      // Direct mode switch via runtime.setStoryMode (as invoked by `/mode tavern`) & setAgent("build") (as invoked by `/mode build`)
      runtime.setStoryMode("tavern")
      await app.renderOnce()
      expect(localRef!.agent.current()?.id).toBe("tavern")
      const modeDeadline = Date.now() + 2000
      while (!postedModes.includes("tavern") && Date.now() < modeDeadline) await Bun.sleep(15)
      expect(postedModes).toContain("tavern")

      runtime.setAgent("build")
      await app.renderOnce()
      expect(localRef!.agent.current()?.id).toBe("build")
    } finally {
      app.renderer.destroy()
      disposeRuntime()
    }
  })

  test("Deliverable 4: Slash autocomplete hides OPENTROPE_HIDDEN_COMMANDS when show_advanced_commands is false, shows them when true, and translates descriptions in zh", async () => {
    const ses = session(`ses_slash_filter_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    const sessionFetch = (url: URL) => {
      if (url.pathname === "/api/session") return json({ data: [ses], cursor: {} })
      if (url.pathname === `/api/session/${ses.id}`) return json({ data: ses })
      if (url.pathname === `/api/session/${ses.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${ses.id}/inbox`) return json({ data: [] })
    }

    await using hiddenSetup = await createAppFixture({
      width: 100,
      height: 30,
      config: { animations: false, tabs: { mode: "off" }, locale: "zh", show_advanced_commands: false },
      args: { sessionID: ses.id },
      fetch: sessionFetch,
    })
    await hiddenSetup.ready
    await hiddenSetup.waitForFrame((frame) => frame.includes("命令"))
    await hiddenSetup.waitForVisualIdle({ quietFrames: 3 })

    // Hidden slash commands (/usage, /mcps, /pair) do not appear when show_advanced_commands=false
    await hiddenSetup.mockInput.typeText("/usage")
    await hiddenSetup.waitForFrame((frame) => frame.includes("No matching commands"))
    expect(hiddenSetup.captureCharFrame()).not.toContain("查看用量限额")

    hiddenSetup.mockInput.pressEscape()
    await hiddenSetup.waitForVisualIdle({ quietFrames: 2 })
    for (let i = 0; i < 6; i++) hiddenSetup.mockInput.pressBackspace()
    await hiddenSetup.mockInput.typeText("/status")
    await hiddenSetup.waitForFrame((frame) => frame.includes("查看运行状态"))
    expect(hiddenSetup.captureCharFrame()).toContain("查看运行状态")

    // With show_advanced_commands=true, /usage reappears in slash autocomplete
    await using shownSetup = await createAppFixture({
      width: 100,
      height: 30,
      config: { animations: false, tabs: { mode: "off" }, locale: "zh", show_advanced_commands: true },
      args: { sessionID: ses.id },
      fetch: sessionFetch,
    })
    await shownSetup.ready
    await shownSetup.waitForFrame((frame) => frame.includes("命令"))
    await shownSetup.waitForVisualIdle({ quietFrames: 3 })

    await shownSetup.mockInput.typeText("/usage")
    await shownSetup.waitForFrame((frame) => frame.includes("查看用量限额"))
    expect(shownSetup.captureCharFrame()).toContain("查看用量限额")
  })
})
