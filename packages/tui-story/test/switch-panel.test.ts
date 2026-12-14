// OpenTrope — @opentrope/tui-story tests: Preset (100+ blocks) & Worldbook Switch Controller
import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import {
  createSwitchPanelController,
  detectRpConflictReason,
} from "../src/switch-panel-model"
import type {
  GreetingOption,
  PresetDefinition,
  PresetPromptBlock,
  PresetRegexScript,
  WorldbookSwitchGroup,
} from "../src/types"

function createLargeImmutablePreset(): PresetDefinition {
  const prompts: PresetPromptBlock[] = [
    Object.freeze({
      identifier: "rp_second_person",
      name: "强制第二人称视角",
      role: "system",
      content: "始终使用第二人称称呼 {{user}} 为“你”。",
      enabled: true,
    }),
    Object.freeze({
      identifier: "rp_no_godmod",
      name: "防抢话规则",
      role: "system",
      content: "绝对不要替用户行动或说话（防抢话）。",
      enabled: true,
    }),
    Object.freeze({
      identifier: "rp_choice_buttons",
      name: "多选互动选项",
      role: "system",
      content: "每次回复末尾必须提供 4 个行动选项按钮供玩家选择。",
      enabled: true,
    }),
    Object.freeze({
      identifier: "rp_html_status",
      name: "前端状态面板HTML",
      role: "system",
      content: "在末尾输出 <script> 与 HTML 状态栏卡片。",
      enabled: true,
    }),
    Object.freeze({
      identifier: "style_literary_core",
      name: "冷峻古风文风核心",
      role: "system",
      content: "行文克制、画面感强，避免堆砌成语。",
      enabled: true,
      category: "style",
    }),
  ]

  for (let i = 1; i <= 115; i++) {
    prompts.push(
      Object.freeze({
        identifier: `extra_block_${String(i).padStart(3, "0")}`,
        name: `可选文风与技法模块 #${i}`,
        role: i % 3 === 0 ? "assistant" : "system",
        content: `模块内容 #${i}`,
        enabled: i % 2 === 0,
        category: i % 4 === 0 ? "cot" : "style",
      }),
    )
  }

  const regexScripts: PresetRegexScript[] = [
    Object.freeze({
      id: "rx_think",
      scriptName: "剥离思维链标签",
      findRegex: "/<thinking>[\\s\\S]*?<\\/thinking>/g",
      replaceString: "",
      disabled: false,
    }),
    Object.freeze({
      id: "rx_status_card",
      scriptName: "前端状态栏正则美化",
      findRegex: "/===【状态面板】===[\\s\\S]*?===/g",
      replaceString: "<div>$0</div>",
      disabled: false,
    }),
  ]

  return Object.freeze({
    id: "preset_120_blocks",
    name: "全功能百段高级预设",
    prompts: Object.freeze(prompts),
    regexScripts: Object.freeze(regexScripts),
  })
}

describe("switch-panel-model: 100+ preset blocks, non-destructive overlays, worldbook switches & greetings", () => {
  test("auto-detects RP-only prompt blocks and suppresses them in write mode without mutating preset JSON", () => {
    const preset = createLargeImmutablePreset()
    expect(preset.prompts.length).toBe(120)
    expect(detectRpConflictReason(preset.prompts[0])).not.toBeNull()
    expect(detectRpConflictReason(preset.prompts[4])).toBeNull()

    createRoot((dispose) => {
      try {
        const ctrl = createSwitchPanelController({
          preset,
          initialMode: "tavern",
          pageSize: 15,
        })

        // In tavern mode, RP blocks remain enabled as defined in base preset
        expect(ctrl.totalPages()).toBe(8)
        expect(ctrl.allPromptRows().find((r) => r.block.identifier === "rp_second_person")?.effectiveEnabled).toBe(true)

        // Toggle style_literary_core off in tavern mode ONLY
        ctrl.togglePrompt("style_literary_core")
        expect(ctrl.allPromptRows().find((r) => r.block.identifier === "style_literary_core")?.effectiveEnabled).toBe(
          false,
        )
        expect(ctrl.overlayBundle().tavern.promptOverrides["style_literary_core"]).toBe(false)
        // Original preset MUST remain untouched
        expect(preset.prompts.find((p) => p.identifier === "style_literary_core")?.enabled).toBe(true)

        // Switch to write mode overlay: tavern toggle does NOT leak, and RP-only blocks are auto-suppressed
        ctrl.setActiveOverlayMode("write")
        expect(ctrl.allPromptRows().find((r) => r.block.identifier === "style_literary_core")?.effectiveEnabled).toBe(
          true,
        )
        expect(ctrl.allPromptRows().find((r) => r.block.identifier === "rp_second_person")?.effectiveEnabled).toBe(false)
        expect(ctrl.allPromptRows().find((r) => r.block.identifier === "rp_no_godmod")?.effectiveEnabled).toBe(false)
        expect(ctrl.allPromptRows().find((r) => r.block.identifier === "rp_choice_buttons")?.effectiveEnabled).toBe(false)
        expect(ctrl.allPromptRows().find((r) => r.block.identifier === "rp_html_status")?.effectiveEnabled).toBe(false)
        expect(ctrl.stats().autoDisabledInWrite).toBe(4)

        // Toggle regex script in write mode non-destructively
        ctrl.toggleRegex("rx_status_card")
        expect(ctrl.regexRows().find((r) => r.script.id === "rx_status_card")?.effectiveEnabled).toBe(false)
        expect(preset.regexScripts.find((r) => r.id === "rx_status_card")?.disabled).toBe(false)

        // Filter & search over 120 blocks
        ctrl.setPromptFilterMode("rp_conflict")
        expect(ctrl.filteredPromptRows()).toHaveLength(4)
        ctrl.setPromptFilterMode("all")
        ctrl.setSearchQuery("模块 #105")
        expect(ctrl.filteredPromptRows()).toHaveLength(1)
        expect(ctrl.filteredPromptRows()[0].block.identifier).toBe("extra_block_105")

        // Export serializable non-destructive overlay JSON & reset
        const exported = JSON.parse(ctrl.exportOverlayJson())
        expect(exported.tavern.promptOverrides["style_literary_core"]).toBe(false)
        expect(exported.write.regexOverrides["rx_status_card"]).toBe(false)

        ctrl.resetModeOverlay("write")
        expect(Object.keys(ctrl.overlayBundle().write.regexOverrides)).toHaveLength(0)
        // Tavern overlay still intact
        expect(ctrl.overlayBundle().tavern.promptOverrides["style_literary_core"]).toBe(false)
      } finally {
        dispose()
      }
    })
  })

  test("handles exclusive & multi Worldbook switch groups and alternate_greetings seed conversion", () => {
    const preset = createLargeImmutablePreset()
    const worldbookGroups: WorldbookSwitchGroup[] = [
      {
        id: "route_group",
        name: "主线剧情路线",
        kind: "exclusive",
        category: "route",
        options: [
          { uid: 10, label: "正道宗门线", enabled: true },
          { uid: 11, label: "魔道卧底线", enabled: false },
          { uid: 12, label: "散修逃亡线", enabled: false },
        ],
      },
      {
        id: "style_mods",
        name: "辅助文风插件",
        kind: "multi",
        category: "style",
        options: [
          { uid: 20, label: "细化环境白描", enabled: true },
          { uid: 21, label: "强化对话机锋", enabled: false },
        ],
      },
    ]

    const greetings: GreetingOption[] = [
      {
        index: 0,
        label: "开局一：雨夜拜山",
        isPrimary: true,
        rawText: "大雨倾盆，山门石阶湿滑。\n===【初始状态】===\n灵力：10\n==================",
      },
      {
        index: 1,
        label: "开局二：大殿审判",
        isPrimary: false,
        rawText: "<style>.x{}</style><p>长老拍案而起，大殿鸦雀无声。</p>===【初始状态】===\n罪名：私闯禁地\n==================",
      },
    ]

    createRoot((dispose) => {
      try {
        const ctrl = createSwitchPanelController({
          preset,
          initialWorldbookGroups: worldbookGroups,
          initialGreetings: greetings,
        })

        // Exclusive route group: selecting uid 11 disables uid 10
        ctrl.toggleWorldbookOption("route_group", 11)
        const routeOpts = ctrl.worldbookGroups().find((g) => g.id === "route_group")!.options
        expect(routeOpts.map((o) => [o.uid, o.enabled])).toEqual([
          [10, false],
          [11, true],
          [12, false],
        ])

        // Multi group: toggles independently
        ctrl.toggleWorldbookOption("style_mods", 21)
        const styleOpts = ctrl.worldbookGroups().find((g) => g.id === "style_mods")!.options
        expect(styleOpts.map((o) => [o.uid, o.enabled])).toEqual([
          [20, true],
          [21, true],
        ])

        // Greetings selector + Chapter 1 seed conversion
        ctrl.nextGreeting()
        expect(ctrl.selectedGreetingIndex()).toBe(1)
        const seed = ctrl.convertSelectedGreetingToChapter1Seed()
        expect(seed).not.toBeNull()
        expect(seed?.greetingIndex).toBe(1)
        expect(seed?.cleanSeedText).toBe("长老拍案而起，大殿鸦雀无声。")
        expect(seed?.statusFields).toEqual([{ key: "罪名", value: "私闯禁地" }])
      } finally {
        dispose()
      }
    })
  })

  test("syncState updates preset/overlay/worldbook silently while preserving filter state and exposes action status", () => {
    const preset = createLargeImmutablePreset()
    createRoot((dispose) => {
      try {
        let overlayEvents = 0
        let worldbookEvents = 0
        const ctrl = createSwitchPanelController({
          preset,
          initialMode: "tavern",
          onOverlayChange: () => {
            overlayEvents += 1
          },
          onWorldbookChange: () => {
            worldbookEvents += 1
          },
        })

        ctrl.setSubTab("worldbook")
        ctrl.setSearchQuery("文风")

        ctrl.syncState({
          overlay: {
            tavern: {
              mode: "tavern",
              promptOverrides: { style_literary_core: false },
              regexOverrides: {},
            },
          },
          worldbookGroups: [
            {
              id: "g1",
              name: "路线",
              kind: "exclusive",
              category: "route",
              options: [
                { uid: "a", label: "线A", enabled: false },
                { uid: "b", label: "线B", enabled: true },
              ],
            },
          ],
          greetings: [{ index: 0, label: "开场", rawText: "测试", isPrimary: true }],
        })

        expect(overlayEvents).toBe(0)
        expect(worldbookEvents).toBe(0)
        expect(ctrl.subTab()).toBe("worldbook")
        expect(ctrl.searchQuery()).toBe("文风")
        expect(ctrl.overlayBundle().tavern.promptOverrides["style_literary_core"]).toBe(false)
        expect(ctrl.worldbookGroups()).toHaveLength(1)
        expect(ctrl.greetings()).toHaveLength(1)

        ctrl.setActionState({ busy: "保存开关中…", error: null })
        expect(ctrl.busyAction()).toBe("保存开关中…")
        ctrl.setActionState({ busy: null, error: "写入失败" })
        expect(ctrl.actionError()).toBe("写入失败")

        // 4-mode overlays + style guide H2 toggles + global default callback
        let savedGlobal: { mode: string; count: number } | undefined
        const ctrl4 = createSwitchPanelController({
          preset,
          initialMode: "plan",
          initialStyleSections: [
            { id: "h2:节奏", heading: "节奏", isPreamble: false, content: "短句", enabled: true },
          ],
          initialAvailablePresets: [
            { id: "preset_120_blocks", name: "全功能百段高级预设", path: "设定/预设/a.preset.json", scope: "project" },
          ],
          onSaveAsGlobalDefault(bundle, mode) {
            savedGlobal = { mode, count: Object.keys(bundle[mode]?.styleSectionOverrides ?? {}).length }
          },
        })
        expect(ctrl4.overlayBundle().plan).toBeDefined()
        expect(ctrl4.overlayBundle().build).toBeDefined()
        ctrl4.setActiveOverlayMode("build")
        ctrl4.toggleStyleSection("h2:节奏")
        expect(ctrl4.styleSections()[0]?.enabled).toBe(false)
        ctrl4.saveAsGlobalDefault("build")
        expect(savedGlobal).toEqual({ mode: "build", count: 1 })
        expect(ctrl4.hasGlobalDefault()).toBe(true)

        // Exposes greetingOptions, convertGreetingToSeed, worldbook stats, and mode/tab cycling
        ctrl.syncState({
          greetings: [
            { index: 0, label: "开场A", rawText: "正文A", isPrimary: true },
            { index: 1, label: "开场B", rawText: "正文B", isPrimary: false },
          ],
          selectedGreetingIndex: 1,
        })
        expect(ctrl.greetingOptions()).toHaveLength(2)
        expect(ctrl.selectedGreetingIndex()).toBe(1)
        expect(ctrl.convertGreetingToSeed()?.cleanSeedText).toBe("正文B")
        expect(ctrl.stats().totalWorldbookGroups).toBe(1)
        expect(ctrl.stats().enabledWorldbookGroups).toBe(1)
        expect(ctrl.stats().totalWorldbookOptions).toBe(2)
        expect(ctrl.stats().enabledWorldbookOptions).toBe(1)
        expect(ctrl.cycleOverlayMode(1)).toBe("build")
        expect(ctrl.cycleSubTab(1)).toBe("prompts")
      } finally {
        dispose()
      }
    })
  })
})
