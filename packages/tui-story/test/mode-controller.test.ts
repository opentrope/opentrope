// OpenTrope — @opentrope/tui-story tests: 3-Mode Tab Bar & Controller
import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import {
  canWriteWorkspacePath,
  createModeController,
  formatPresetIndicator,
  getModePolicy,
  matchesGlobPattern,
  resolveActivePresetBinding,
} from "../src/mode-controller"
import type { PresetBindingSpec } from "../src/types"

describe("mode-controller: plan / write / tavern modes and preset binding resolution", () => {
  test("enforces 正文/ physical read-only protection strictly in plan mode", () => {
    expect(getModePolicy("plan").bodyReadOnly).toBe(true)
    expect(getModePolicy("plan").lockBadge).toBe("🔒 Body RO")
    expect(getModePolicy("plan", "zh").lockBadge).toContain("正文/")

    expect(canWriteWorkspacePath("plan", "正文/第001章.md").allowed).toBe(false)
    expect(canWriteWorkspacePath("plan", "./正文/第002章.md").allowed).toBe(false)
    expect(canWriteWorkspacePath("plan", "设定/角色/主角.card.json").allowed).toBe(true)
    expect(canWriteWorkspacePath("plan", "大纲/细纲_第001章.md").allowed).toBe(true)

    expect(canWriteWorkspacePath("write", "正文/第001章.md").allowed).toBe(true)
    expect(canWriteWorkspacePath("tavern", "追踪/branches/trial-1.json").allowed).toBe(true)
  })

  test("resolves (provider, model) -> preset bindings by glob specificity and priority", () => {
    expect(matchesGlobPattern("*gemini*", "google/gemini-2.5-pro")).toBe(true)
    expect(matchesGlobPattern("*claude*", "google/gemini-2.5-pro")).toBe(false)

    const bindings: PresetBindingSpec[] = [
      { provider_id: "*", model_glob: "*", preset: "generic.preset.json", priority: 1 },
      { provider_id: "newapi", model_glob: "*gemini*", preset: "gemini-prose.preset.json", overlay: "write" },
      {
        provider_id: "newapi",
        model_glob: "gemini-2.5-pro",
        preset: "gemini-25-exact.preset.json",
        overlay: "write",
      },
      {
        provider_id: "newapi",
        model_glob: "*claude*",
        preset: "disabled-claude.preset.json",
        enabled: false,
      },
    ]

    const exact = resolveActivePresetBinding(bindings, "newapi", "gemini-2.5-pro")
    expect(exact.presetName).toBe("gemini-25-exact.preset.json")
    expect(formatPresetIndicator(exact, "write")).toBe("newapi/gemini-2.5-pro -> gemini-25-exact.preset.json [write]")

    const wildcard = resolveActivePresetBinding(bindings, "newapi", "gemini-2.0-flash")
    expect(wildcard.presetName).toBe("gemini-prose.preset.json")

    const fallback = resolveActivePresetBinding(bindings, "newapi", "claude-3.7-sonnet")
    expect(fallback.presetName).toBe("generic.preset.json")
  })

  test("cycles modes, tracks tavern branch indicator, and notifies mode listeners", () => {
    createRoot((dispose) => {
      try {
        const transitions: string[] = []
        const ctrl = createModeController({
          initialMode: "plan",
          initialBranchName: "trial-alt-ending",
          initialProviderId: "newapi",
          initialModelId: "deepseek-r1",
          presetBindings: [
            { provider_id: "newapi", model_glob: "*deepseek*", preset: "武侠冷峻文风.preset" },
          ],
          onModeChange: (next, prev) => transitions.push(`${prev}->${next}`),
        })

        expect(ctrl.bodyReadOnlyLocked()).toBe(true)
        expect(ctrl.formatStatusLine()).toContain("🔒 Body RO")
        expect(ctrl.formatStatusLine()).toContain("newapi/deepseek-r1 -> 武侠冷峻文风.preset [write]")
        expect(ctrl.canWritePath("正文/第001章.md").allowed).toBe(false)

        expect(ctrl.cycleMode(1)).toBe("write")
        expect(ctrl.bodyReadOnlyLocked()).toBe(false)
        expect(ctrl.canWritePath("正文/第001章.md").allowed).toBe(true)

        expect(ctrl.cycleMode(1)).toBe("tavern")
        expect(ctrl.formatStatusLine()).toContain("⎇ Branch:trial-alt-ending")
        expect(ctrl.formatStatusLine()).toContain("[tavern]")

        ctrl.setLocale("zh")
        expect(ctrl.formatStatusLine()).toContain("⎇ 分支:trial-alt-ending")

        expect(ctrl.cycleMode(1)).toBe("plan")
        expect(transitions).toEqual(["plan->write", "write->tavern", "tavern->plan"])
      } finally {
        dispose()
      }
    })
  })
})
