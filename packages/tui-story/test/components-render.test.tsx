/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story tests: Real OpenTUI Solid component render checks
import { testRender } from "@opentui/solid"
import { describe, expect, test } from "bun:test"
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
    const app = await testRender(() => <ModeTabBar controller={bundle.mode} />, { width: 110, height: 6 })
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
    const app = await testRender(() => <VariablePanel controller={bundle.variables} />, { width: 100, height: 24 })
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
    const app = await testRender(() => <OutlineTreePanel controller={bundle.outline} />, { width: 90, height: 20 })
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
    const app = await testRender(() => <FloorBranchPanel controller={bundle.branches} />, { width: 105, height: 22 })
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

  test("renders SwitchPanel with non-destructive overlay badges and auto-suppressed RP blocks", async () => {
    const bundle = createDemoBundle()
    const app = await testRender(() => <SwitchPanel controller={bundle.switches!} />, { width: 100, height: 20 })
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("无损 Overlay")
      expect(frame).toContain("写书自动屏蔽")
      expect(frame).toContain("白描叙事核心")

      bundle.switches!.setSubTab("worldbook")
      await app.renderOnce()
      const wbFrame = app.captureCharFrame()
      expect(wbFrame).toContain("文风路线")
      expect(wbFrame).toContain("冷峻古风")
      expect(wbFrame).toContain("多开局选择器")
      expect(wbFrame).toContain("转化为第1章细纲种子")
    } finally {
      app.renderer.destroy()
    }
  })

  test("renders StorySidebar and StoryWorkbench containers", async () => {
    const bundle = createDemoBundle()
    const sidebarApp = await testRender(() => <StorySidebar bundle={bundle} activeTab="variables" />, {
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

    const wbApp = await testRender(() => <StoryWorkbench bundle={bundle} activeTab="branches" />, {
      width: 110,
      height: 28,
    })
    try {
      await wbApp.renderOnce()
      const frame = wbApp.captureCharFrame()
      expect(frame).toContain("OpenTrope 写作工作台")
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
    const wbApp = await testRender(() => <StoryWorkbench bundle={bundle} activeTab="branches" />, {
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
    } finally {
      studioApp.renderer.destroy()
    }
  })
})
