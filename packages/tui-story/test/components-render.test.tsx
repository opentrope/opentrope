/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story tests: Real OpenTUI Solid component render checks
import { testRender } from "@opentui/solid"
import { describe, expect, test } from "bun:test"
import { createSignal } from "solid-js"
import {
  buildOutlineTreeFromFiles,
  createFloorBranchController,
  createModeController,
  createOutlineTreeController,
  createSwitchPanelController,
  createVariablePanelController,
  FloorBranchPanel,
  ModeTabBar,
  OutlineTreePanel,
  PresetStudio,
  StorySidebar,
  StoryWorkbench,
  SwitchPanel,
  VariablePanel,
  type StoryLocale,
  type StoryPanelsBundle,
} from "../src"

function createDemoBundle(): StoryPanelsBundle {
  const mode = createModeController({
    initialMode: "plan",
    initialBranchName: "trial-ch12",
    initialProviderId: "newapi",
    initialModelId: "gemini-2.5-pro",
    presetBindings: [{ provider_id: "newapi", model_glob: "*gemini*", preset: "细腻长篇.preset" }],
  })

  const variables = createVariablePanelController({
    previousTree: {
      position: { chapter: 11, location: "药王谷" },
      characters: { 林尘: { status: "轻伤" } },
      foreshadowing: [{ title: "断剑残纹", status: "已埋" }],
    },
    initialTree: {
      position: { chapter: 12, location: "青云大殿" },
      characters: { 林尘: { status: "<style>.a{}</style>痊愈" } },
      foreshadowing: [{ title: "断剑残纹", status: "推进" }],
      next_chapter_commitments: ["赴约北境"],
    },
  })
  variables.expandAll()

  const scanned = buildOutlineTreeFromFiles("/book", [
    { relativePath: "设定/角色/林尘.card.json" },
    { relativePath: "设定/势力/青云宗.md" },
    { relativePath: "大纲/卷纲_第一卷.md" },
    { relativePath: "大纲/细纲_第001章.md" },
    { relativePath: "正文/第001章_初入青云.md", content: "# 第一章\n\n少年背剑登山，风雪漫天。" },
  ])
  const outline = createOutlineTreeController({
    initialRoots: scanned.roots,
    initialSummary: scanned.summary,
    mode: mode.mode,
  })

  const branches = createFloorBranchController({
    initialBranches: [
      { id: "main", name: "main", isMain: true, floorCount: 1, variableDiffCount: 0 },
      { id: "trial-1", name: "trial-ch12", isMain: false, forkedFromChapter: 12, floorCount: 2, variableDiffCount: 3 },
    ],
    initialSnapshots: [{ snapshotId: "s12", chapterNumber: 12, title: "暗流破局", branchId: "main" }],
    initialBranchId: "trial-1",
    initialFloorsByBranch: {
      "trial-1": [
        {
          nodeId: "f1",
          floorIndex: 1,
          role: "assistant",
          speaker: "青云长老",
          swipes: [
            "长老凝视着玄铁令。<iframe title='战力卡'></iframe>",
            "长老沉默良久，终于点头。",
            "长老冷哼一声。",
          ],
          activeSwipeIndex: 0,
          variablePatchCount: 2,
        },
      ],
    },
  })

  const switches = createSwitchPanelController({
    preset: {
      id: "demo-preset",
      name: "默认长篇预设",
      prompts: [
        {
          identifier: "rp_only",
          name: "防抢话规则",
          content: "不要替用户行动（防抢话）",
          enabled: true,
        },
        {
          identifier: "prose_core",
          name: "白描叙事核心",
          content: "注重动作细节描写",
          enabled: true,
        },
      ],
      regexScripts: [
        { id: "r1", scriptName: "清理思维链", findRegex: "/<think>.*<\\/think>/g", replaceString: "", disabled: false },
      ],
    },
    initialMode: "write",
    initialWorldbookGroups: [
      {
        id: "style",
        name: "文风路线",
        kind: "exclusive",
        category: "style",
        options: [
          { uid: 1, label: "冷峻古风", enabled: true },
          { uid: 2, label: "轻快吐槽", enabled: false },
        ],
      },
    ],
    initialGreetings: [
      { index: 0, label: "雨夜拜山", isPrimary: true, rawText: "夜雨如注，山门紧闭。" },
    ],
  })

  return { mode, variables, outline, branches, switches }
}

describe("OpenTUI Solid components rendering", () => {
  test("renders ModeTabBar with plan lock badge, tavern branch badge, and preset indicator", async () => {
    const bundle = createDemoBundle()
    const app = await testRender(() => <ModeTabBar controller={bundle.mode} locale="zh" />, { width: 110, height: 6 })
    try {
      await app.renderOnce()
      const planFrame = app.captureCharFrame()
      expect(planFrame).toContain("1:plan")
      expect(planFrame).toContain("2:write")
      expect(planFrame).toContain("3:tavern")
      expect(planFrame).toContain("正文/ 只读")
      expect(planFrame).toContain("newapi/gemini-2.5-pro -> 细腻长篇.preset")

      bundle.mode.setMode("tavern")
      await app.renderOnce()
      const tavernFrame = app.captureCharFrame()
      expect(tavernFrame).toContain("trial-ch12")
      expect(tavernFrame).not.toContain("正文/ 只读")
    } finally {
      app.renderer.destroy()
    }
  })

  test("renders VariablePanel with Default Web-Novel summary, diffs, and stripped HTML", async () => {
    const bundle = createDemoBundle()
    const app = await testRender(() => <VariablePanel controller={bundle.variables} locale="zh" />, {
      width: 100,
      height: 24,
    })
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("默认网文变量树")
      expect(frame).toContain("青云大殿")
      expect(frame).toContain("轻伤 -> 痊愈")
      expect(frame).not.toContain("<style>")
    } finally {
      app.renderer.destroy()
    }
  })

  test("renders OutlineTreePanel with settings, outline, chapter counts, and plan lock", async () => {
    const bundle = createDemoBundle()
    const app = await testRender(() => <OutlineTreePanel controller={bundle.outline} locale="zh" />, {
      width: 90,
      height: 20,
    })
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("设定")
      expect(frame).toContain("林尘")
      expect(frame).toContain("大纲")
      expect(frame).toContain("第001章_初入青云")
      expect(frame).toContain("字")
    } finally {
      app.renderer.destroy()
    }
  })

  test("renders FloorBranchPanel with swipe < 1/3 >, folded iframe chip, and 1-click conversion buttons", async () => {
    const bundle = createDemoBundle()
    const app = await testRender(() => <FloorBranchPanel controller={bundle.branches} locale="zh" />, {
      width: 105,
      height: 22,
    })
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("trial-ch12")
      expect(frame).toContain("1/3")
      expect(frame).toContain("长老凝视着玄铁令")
      expect(frame).not.toContain("<iframe")
      expect(frame).toContain("提炼为细纲")
      expect(frame).toContain("润色收编为正文")
      expect(frame).toContain("合并变量回主线")
    } finally {
      app.renderer.destroy()
    }
  })

  test("renders SwitchPanel as compact read-only summary with counts, greeting summary, and Preset Studio button", async () => {
    const bundle = createDemoBundle()
    let studioOpened = 0
    const app = await testRender(
      () => (
        <SwitchPanel
          controller={bundle.switches!}
          locale="zh"
          onOpenStudio={() => {
            studioOpened += 1
          }}
        />
      ),
      {
        width: 100,
        height: 20,
      },
    )
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("预设摘要 · 默认长篇预设")
      expect(frame).toContain("正文模式")
      expect(frame).toContain("预设模块: 1/2")
      expect(frame).toContain("正则脚本: 1/1")
      expect(frame).toContain("世界书开关组: 1/1")
      expect(frame).toContain("文风指南: 0/0")
      expect(frame).toContain("当前开场白 (1/1): 雨夜拜山")
      expect(frame).toContain("[打开预设工坊]")
      // Duplicate interactive toggle checklists must not exist in SwitchPanel
      expect(frame).not.toContain("白描叙事核心")
      expect(frame).not.toContain("冷峻古风")
      expect(studioOpened).toBe(0)
    } finally {
      app.renderer.destroy()
    }
  })

  test("ModeTabBar omits dead [Sidebar] button even when non-compact with onToggleSidebar", async () => {
    const bundle = createDemoBundle()
    const app = await testRender(
      () => <ModeTabBar controller={bundle.mode} locale="en" compact={false} onToggleSidebar={() => {}} />,
      { width: 110, height: 6 },
    )
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).not.toContain("[Sidebar]")
      expect(frame).not.toContain("[侧栏开关]")
    } finally {
      app.renderer.destroy()
    }
  })

  test("renders StorySidebar and StoryWorkbench containers", async () => {
    const bundle = createDemoBundle()
    const sidebarApp = await testRender(() => <StorySidebar bundle={bundle} activeTab="variables" locale="zh" />, {
      width: 44,
      height: 24,
    })
    try {
      await sidebarApp.renderOnce()
      const frame = sidebarApp.captureCharFrame()
      expect(frame).toContain("OpenTrope 创作面板")
      expect(frame).toContain("变量")
      expect(frame).toContain("大纲")
      expect(frame).toContain("分支")
      expect(frame).toContain("开关")
    } finally {
      sidebarApp.renderer.destroy()
    }

    const wbApp = await testRender(() => <StoryWorkbench bundle={bundle} activeTab="branches" locale="zh" />, {
      width: 110,
      height: 28,
    })
    try {
      await wbApp.renderOnce()
      const frame = wbApp.captureCharFrame()
      expect(frame).toContain("OpenTrope 工作台")
      expect(frame).toContain("楼层与分支")
      expect(frame).toContain("提炼为细纲")
    } finally {
      wbApp.renderer.destroy()
    }
  })

  test("renders live sync status badge and async action indicators", async () => {
    const bundle = {
      ...createDemoBundle(),
      syncStatus: () => "connected" as const,
    }
    bundle.branches.setActionState({ busy: "正在提炼为细纲…", error: null })
    const wbApp = await testRender(() => <StoryWorkbench bundle={bundle} activeTab="branches" locale="zh" />, {
      width: 110,
      height: 28,
    })
    try {
      await wbApp.renderOnce()
      const frame = wbApp.captureCharFrame()
      expect(frame).toContain("● 实时同步")
      expect(frame).toContain("⏳ 正在提炼为细纲…")
    } finally {
      wbApp.renderer.destroy()
    }
  })

  test("renders PresetStudio with 4 overlay modes, style guide sections, and save/reset buttons", async () => {
    const bundle = createDemoBundle()
    bundle.switches!.syncState({
      styleSections: [
        { id: "h2:叙事节奏", heading: "叙事节奏", isPreamble: false, content: "## 叙事节奏\n紧凑", enabled: true },
      ],
      availablePresets: [
        { id: "demo-preset", name: "默认长篇预设", path: "设定/预设/demo.preset.json", scope: "project" },
        { id: "global-preset", name: "全局精简预设", path: "presets/global.preset.json", scope: "global" },
      ],
      hasGlobalDefault: true,
    })

    const studioApp = await testRender(() => <PresetStudio controller={bundle.switches!} onClose={() => {}} />, {
      width: 116,
      height: 30,
    })
    try {
      await studioApp.renderOnce()
      const frame = studioApp.captureCharFrame()
      expect(frame).toContain("Preset Studio")
      expect(frame).toContain("Save as Global Default")
      expect(frame).toContain("plan")
      expect(frame).toContain("write")
      expect(frame).toContain("tavern")
      expect(frame).toContain("build")

      bundle.switches!.setSubTab("style")
      await studioApp.renderOnce()
      const styleFrame = studioApp.captureCharFrame()
      expect(styleFrame).toContain("叙事节奏")

      bundle.switches!.setSubTab("worldbook")
      await studioApp.renderOnce()
      const wbFrame = studioApp.captureCharFrame()
      expect(wbFrame).toContain("文风路线")
      expect(wbFrame).toContain("冷峻古风")
      expect(wbFrame).toContain("Greetings (1/1)")
      expect(wbFrame).toContain("雨夜拜山")
      expect(wbFrame).toContain("[Use as Ch.1 Outline Seed]")
    } finally {
      studioApp.renderer.destroy()
    }
  })

  test("defaults to pure English UI chrome with zero CJK across all components and switches reactively to zh", async () => {
    const mode = createModeController({
      initialMode: "plan",
      initialBranchName: "trial-alt",
      initialProviderId: "openai",
      initialModelId: "gpt-4o",
      presetBindings: [{ provider_id: "openai", model_glob: "*", preset: "clean-novel.preset.json" }],
    })
    const variables = createVariablePanelController({
      previousTree: {
        position: { chapter: 1, location: "Harbor" },
        characters: { Elena: { status: "tired" } },
      },
      initialTree: {
        position: { chapter: 2, location: "Citadel" },
        characters: { Elena: { status: "<iframe title='Widget'></iframe>steady" } },
        next_chapter_commitments: ["Meet the archivist"],
      },
    })
    variables.expandAll()

    const builtOutline = buildOutlineTreeFromFiles("/tmp/en-story", [
      { relativePath: "设定/角色/Elena.card.json" },
      { relativePath: "大纲/Volume-1.md" },
      { relativePath: "正文/Chapter-01.md", content: "# Ch 1\n\nRain fell over the slate roofs." },
    ])
    const outline = createOutlineTreeController({
      initialRoots: builtOutline.roots,
      initialSummary: builtOutline.summary,
      mode: mode.mode,
    })

    const branches = createFloorBranchController({
      initialBranches: [{ id: "trial-1", name: "trial-alt", isMain: false, forkedFromChapter: 1, floorCount: 1, variableDiffCount: 1 }],
      initialSnapshots: [{ snapshotId: "s1", chapterNumber: 1, title: "Arrival", branchId: "main", charCount: 400 }],
      initialBranchId: "trial-1",
      initialFloorsByBranch: {
        "trial-1": [
          {
            nodeId: "f1",
            floorIndex: 1,
            role: "assistant",
            speaker: "Narrator",
            swipes: ['<iframe title="HUD"></iframe>Lanterns flickered along the quay.'],
            activeSwipeIndex: 0,
            variablePatchCount: 1,
          },
        ],
      },
    })

    const switches = createSwitchPanelController({
      preset: {
        id: "clean-preset",
        name: "Clean Novel",
        prompts: [
          { identifier: "prose", name: "Crisp Prose", content: "Show, do not tell.", enabled: true },
          { identifier: "rp", name: "Anti-Godmod", content: "Never act for {{user}}.", enabled: true },
        ],
        regexScripts: [],
      },
      initialMode: "write",
      initialWorldbookGroups: [
        {
          id: "g1",
          name: "Tone Route",
          kind: "exclusive",
          category: "style",
          options: [{ uid: 1, label: "Noir", enabled: true }],
        },
      ],
      initialGreetings: [{ index: 0, label: "Opening", isPrimary: true, rawText: "Mist covered the docks." }],
    })

    const [locale, setLocale] = createSignal<StoryLocale>("en")
    const bundle: StoryPanelsBundle = {
      mode,
      variables,
      outline,
      branches,
      switches,
      syncStatus: () => "connected",
      locale,
    }

    const wbApp = await testRender(() => <StoryWorkbench bundle={bundle} activeTab="variables" />, {
      width: 118,
      height: 30,
    })
    const studioApp = await testRender(() => <PresetStudio controller={switches} locale={locale()} onClose={() => {}} />, {
      width: 116,
      height: 28,
    })
    const sidebarApp = await testRender(() => <StorySidebar bundle={bundle} activeTab="outline" />, {
      width: 56,
      height: 24,
    })

    try {
      // Check every Workbench tab + Sidebar + PresetStudio under default EN -> strictly zero CJK
      for (const tab of ["variables", "outline", "branches", "switches"] as const) {
        const subApp = await testRender(() => <StoryWorkbench bundle={bundle} activeTab={tab} />, {
          width: 118,
          height: 30,
        })
        try {
          await subApp.renderOnce()
          const frame = subApp.captureCharFrame()
          expect(/[\u4e00-\u9fff]/.test(frame)).toBe(false)
        } finally {
          subApp.renderer.destroy()
        }
      }

      await sidebarApp.renderOnce()
      const enSidebar = sidebarApp.captureCharFrame()
      expect(enSidebar).toContain("OpenTrope Panel")
      expect(/[\u4e00-\u9fff]/.test(enSidebar)).toBe(false)

      await studioApp.renderOnce()
      const enStudio = studioApp.captureCharFrame()
      expect(enStudio).toContain("Preset Studio")
      expect(/[\u4e00-\u9fff]/.test(enStudio)).toBe(false)
      switches.setSubTab("style")
      await studioApp.renderOnce()
      expect(/[\u4e00-\u9fff]/.test(studioApp.captureCharFrame())).toBe(false)

      // Live toggle to zh without recreating controllers or unmounting
      setLocale("zh")
      await wbApp.renderOnce()
      const zhWb = wbApp.captureCharFrame()
      expect(zhWb).toContain("OpenTrope 工作台")
      expect(zhWb).toContain("● 实时同步")
      expect(zhWb).toContain("变量 · 默认网文变量树")

      await sidebarApp.renderOnce()
      expect(sidebarApp.captureCharFrame()).toContain("OpenTrope 创作面板")

      await studioApp.renderOnce()
      expect(studioApp.captureCharFrame()).toContain("预设工坊")
    } finally {
      wbApp.renderer.destroy()
      studioApp.renderer.destroy()
      sidebarApp.renderer.destroy()
    }
  })
})
