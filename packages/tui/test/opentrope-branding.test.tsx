/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { DialogAbout } from "../src/component/dialog-about"
import { buildIssueURL } from "../src/component/error-component"
import { ConfigProvider } from "../src/config"
import { TuiKeybind } from "../src/config/keybind"
import { ClientContext } from "../src/context/client"
import { EpilogueProvider } from "../src/context/epilogue"
import { ExitProvider } from "../src/context/exit"
import { Keymap } from "../src/context/keymap"
import { LogProvider } from "../src/context/log"
import { TuiAppProvider } from "../src/context/runtime"
import { StorageProvider } from "../src/context/storage"
import { ThemeProvider } from "../src/context/theme"
import {
  UpdateNotificationProvider,
  useUpdateNotification,
  type UpdateSource,
} from "../src/context/update-notification"
import { DialogProvider } from "../src/ui/dialog"
import { ToastProvider } from "../src/ui/toast"
import { configDirectories, projectConfigDirectories } from "../src/util/config-directories"
import { emptyThemeSource, tmpdir } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

describe("OpenTrope TUI branding & isolation", () => {
  test("uses opentrope.* command IDs and removes legacy opencode.* command IDs", () => {
    const keys = Object.keys(TuiKeybind.Definitions)
    expect(keys).toContain("opentrope.settings")
    expect(keys).toContain("opentrope.status")
    expect(keys).toContain("opentrope.debug")
    expect(keys).toContain("opentrope.about")
    expect(keys).toContain("opentrope.workbench.open")
    expect(keys).toContain("opentrope.config.open")
    expect(keys).toContain("opentrope.studio.open")
    expect(keys).toContain("opentrope.sidebar.toggle")
    expect(keys).toContain("opentrope.mode.picker")
    expect(keys).not.toContain("opencode.settings")
    expect(keys).not.toContain("opencode.status")
    expect(keys).not.toContain("opencode.debug")
    expect(keys).not.toContain("model.dialog.usage")
    expect(TuiKeybind.Definitions["app.exit"].default).toBe("ctrl+c,ctrl+d")
    expect(TuiKeybind.Definitions["opentrope.workbench.open"].default).toBe("<leader>v")
    expect(TuiKeybind.Definitions["opentrope.config.open"].default).toBe("<leader>h")
    expect(TuiKeybind.Definitions["opentrope.studio.open"].default).toBe("<leader>k")
    expect(TuiKeybind.Definitions["opentrope.sidebar.toggle"].default).toBe("<leader>j")
    expect(TuiKeybind.Definitions["opentrope.mode.picker"].default).toBe("<leader>d")
    expect(TuiKeybind.Definitions["opentrope.status"].default).toBe("<leader>s")
  })

  test("scans .opentrope config directories and never .opencode", () => {
    const global = "/tmp/isolated-config/opentrope"
    const project = "/tmp/workspace/novel"
    const dirs = configDirectories(global, project)
    expect(dirs).toContain(global)
    expect(dirs).toContain(path.join(project, ".opentrope"))
    expect(dirs.some((item) => item.includes(".opencode"))).toBe(false)

    const projDirs = projectConfigDirectories(project, path.join(project, "chapters"))
    expect(projDirs).toEqual([path.join(project, ".opentrope"), path.join(project, "chapters", ".opentrope")])
  })

  test("DialogAbout displays OpenTrope metadata and disabled auto-update notice", async () => {
    await using temporary = await tmpdir()
    const app = await testRender(
      () => (
        <TestTuiContexts directory={temporary.path} paths={{ state: temporary.path }}>
          <TuiAppProvider value={{ name: "opentrope", version: "0.1.0-alpha.0", channel: "alpha" }}>
            <ConfigProvider config={createTuiResolvedConfig()}>
              <ThemeProvider mode="dark" source={emptyThemeSource}>
                <Keymap.Provider>
                  <ToastProvider>
                    <DialogProvider>
                      <DialogAbout />
                    </DialogProvider>
                  </ToastProvider>
                </Keymap.Provider>
              </ThemeProvider>
            </ConfigProvider>
          </TuiAppProvider>
        </TestTuiContexts>
      ),
      { width: 90, height: 24, kittyKeyboard: true },
    )

    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("About OpenTrope")
      expect(frame).toContain("0.1.0-alpha.0")
      expect(frame).toContain("https://opentrope.com")
      expect(frame).toContain("AGPL-3.0-only")
      expect(frame).toContain("Disabled")
    } finally {
      app.renderer.destroy()
    }
  })

  test("UpdateNotificationProvider disables upstream opencode auto-updates by default", async () => {
    await using temporary = await tmpdir()
    let subscribed = 0
    let checked = 0
    let applied = 0
    const listeners = new Map<string, Set<(event: any) => void>>()
    const clientMock = {
      event: {
        on(type: string, handler: (event: any) => void) {
          const set = listeners.get(type) ?? new Set()
          set.add(handler)
          listeners.set(type, set)
          return () => set.delete(handler)
        },
        listen: () => () => {},
      },
    }
    const updater: UpdateSource = {
      remote: false,
      subscribe() {
        subscribed++
        return () => {}
      },
      async check() {
        checked++
        return { type: "available", version: "9.9.9" }
      },
      async apply() {
        applied++
      },
    }

    let handle: ReturnType<typeof useUpdateNotification> | undefined
    function Probe() {
      handle = useUpdateNotification()
      return <box />
    }

    const app = await testRender(
      () => (
        <TestTuiContexts directory={temporary.path} paths={{ state: temporary.path }}>
          <LogProvider log={() => {}}>
            <ExitProvider exit={() => {}}>
              <EpilogueProvider value={{ session: () => {}, updatedVersion: () => {} }}>
                <StorageProvider>
                  <ClientContext.Provider value={clientMock as any}>
                    <ConfigProvider config={createTuiResolvedConfig()}>
                      <ThemeProvider mode="dark" source={emptyThemeSource}>
                        <Keymap.Provider>
                          <ToastProvider>
                            <DialogProvider>
                              <UpdateNotificationProvider updater={updater}>
                                <Probe />
                              </UpdateNotificationProvider>
                            </DialogProvider>
                          </ToastProvider>
                        </Keymap.Provider>
                      </ThemeProvider>
                    </ConfigProvider>
                  </ClientContext.Provider>
                </StorageProvider>
              </EpilogueProvider>
            </ExitProvider>
          </LogProvider>
        </TestTuiContexts>
      ),
      { width: 80, height: 24 },
    )

    try {
      await app.renderOnce()
      expect(subscribed).toBe(0)
      expect(checked).toBe(0)
      expect(applied).toBe(0)
      expect(handle?.open).toBeUndefined()
      expect(handle?.notification()).toBeUndefined()
      expect(listeners.get("installation.update-available")?.size ?? 0).toBe(0)
      expect(listeners.get("installation.updated")?.size ?? 0).toBe(0)
    } finally {
      app.renderer.destroy()
    }
  })

  test("buildIssueURL targets org bug_report.yml template with matching field ids", () => {
    const url = buildIssueURL("boom", "Error: boom\n  at app.tsx:1:1", "0.1.0-alpha.0")
    expect(url.origin + url.pathname).toBe("https://github.com/opentrope/opentrope/issues/new")
    expect(url.searchParams.get("template")).toBe("bug_report.yml")
    expect(url.searchParams.get("title")).toBe("[Bug]: TUI crash: boom")
    expect(url.searchParams.get("component")).toBe("CLI / TUI (`opentrope` / `otr`)")
    expect(url.searchParams.get("description")).toContain("boom")
    expect(url.searchParams.get("repro")).toContain("OpenTrope crash screen")
    expect(url.searchParams.get("environment")).toContain("0.1.0-alpha.0")
    expect(url.searchParams.get("logs")).toBe("Error: boom\n  at app.tsx:1:1")

    const clipped = buildIssueURL("boom", "at line\n".repeat(2000), "0.1.0-alpha.0")
    expect(clipped.toString().length).toBeLessThanOrEqual(6000)
    expect(clipped.searchParams.get("logs")).toEndWith("\n… (truncated)")
  })
})
