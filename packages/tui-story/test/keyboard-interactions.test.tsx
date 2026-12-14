/** @jsxImportSource @opentui/solid */
// OpenTrope — @opentrope/tui-story tests: Full keyboard navigation, inline variable editing + undo,
// BranchPanel P1-5 LLM confirmation, SwitchPanel Enter/o trigger, and PresetStudio modal control.

import { KeyEvent } from "@opentui/core"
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
  cycleIndex,
  digitKeyToIndex,
  FloorBranchPanel,
  isStoryModalOpen,
  OutlineTreePanel,
  PresetStudio,
  registerStoryModal,
  shouldHandlePanelKeyboard,
  StorySidebar,
  StoryWorkbench,
  SwitchPanel,
  VariablePanel,
  type Chapter1SeedPayload,
  type FloorConversionRequest,
  type GreetingOption,
  type JsonPatchOperation,
  type PrimaryMode,
  type StoryPanelTab,
  type StoryPanelsBundle,
} from "../src"

function makeKeyEvent(overrides: Partial<ConstructorParameters<typeof KeyEvent>[0]>): KeyEvent {
  return new KeyEvent({
    name: "",
    ctrl: false,
    meta: false,
    shift: false,
    option: false,
    sequence: "",
    number: false,
    raw: "",
    eventType: "press",
    source: "kitty",
    ...overrides,
  })
}

function createInteractiveBundle(opts?: {
  readonly onPatchVariables?: (patch: readonly JsonPatchOperation[], note?: string) => void
  readonly onUndoVariables?: () => void
  readonly onConversionAction?: (req: FloorConversionRequest) => void
  readonly onSelectFile?: (relPath: string) => void
  readonly onOpenStudio?: () => void
  readonly onSaveAsGlobalDefault?: (mode: string) => void
  readonly onResetDefaults?: (mode: string) => void
  readonly onSelectGreeting?: (greeting: GreetingOption) => void
  readonly onConvertGreetingToSeed?: (payload: Chapter1SeedPayload) => void
  readonly distillModel?: string | null
  readonly polishModel?: string | null
}): StoryPanelsBundle {
  const mode = createModeController({ initialMode: "write" })
  const variables = createVariablePanelController({
    previousTree: {
      position: { chapter: 11, location: "Harbor" },
      flags: { ready: false },
    },
    initialTree: {
      position: { chapter: 12, location: "Citadel" },
      flags: { ready: true },
    },
    onPatchVariables: opts?.onPatchVariables,
    onUndoVariables: opts?.onUndoVariables,
  })
  variables.expandAll()

  const scanned = buildOutlineTreeFromFiles("/story", [
    { relativePath: "设定/角色/Elena.card.json" },
    { relativePath: "大纲/Volume-1.md" },
    { relativePath: "正文/Chapter-01.md", content: "# Ch 1\n\nStorm over the citadel." },
  ])
  const outline = createOutlineTreeController({
    initialRoots: scanned.roots,
    initialSummary: scanned.summary,
    mode: mode.mode,
    onSelectFile: (entry) => opts?.onSelectFile?.(entry.relativePath),
  })

  const branches = createFloorBranchController({
    initialBranches: [
      { id: "main", name: "main", isMain: true, floorCount: 1, variableDiffCount: 0 },
      { id: "trial-1", name: "trial-ch12", isMain: false, forkedFromChapter: 12, floorCount: 2, variableDiffCount: 2 },
    ],
    initialSnapshots: [{ snapshotId: "snap-12", chapterNumber: 12, title: "Storm", branchId: "main" }],
    initialBranchId: "trial-1",
    initialResolvedDistillModel: opts && "distillModel" in opts ? opts.distillModel : "openai/gpt-4.1-mini",
    initialResolvedPolishModel: opts && "polishModel" in opts ? opts.polishModel : "anthropic/claude-sonnet-4-5",
    initialFloorsByBranch: {
      "trial-1": [
        {
          nodeId: "f1",
          floorIndex: 1,
          role: "user",
          speaker: "Elena",
          swipes: ["I step onto the bridge."],
          activeSwipeIndex: 0,
        },
        {
          nodeId: "f2",
          floorIndex: 2,
          role: "assistant",
          speaker: "Warden",
          swipes: ["The gate remains sealed.", "The gate slowly groans open.", "Turn back now."],
          activeSwipeIndex: 0,
          variablePatchCount: 1,
        },
      ],
      main: [
        {
          nodeId: "m1",
          floorIndex: 1,
          role: "assistant",
          speaker: "Narrator",
          swipes: ["Mainline chapter one."],
          activeSwipeIndex: 0,
        },
      ],
    },
    onConversionAction: opts?.onConversionAction,
  })

  const switches = createSwitchPanelController({
    preset: {
      id: "studio-preset",
      name: "Clean Novel Preset",
      prompts: [
        { identifier: "prose_core", name: "Crisp Prose", content: "Show, do not tell.", enabled: true },
        { identifier: "rp_guard", name: "Anti-Godmod", content: "Never act for {{user}}.", enabled: true },
      ],
      regexScripts: [
        { id: "rx_think", scriptName: "Strip Think", findRegex: "/<think>.*<\\/think>/g", replaceString: "", disabled: false },
      ],
    },
    initialMode: "write",
    initialStyleSections: [
      { id: "h2:pacing", heading: "Pacing", isPreamble: false, content: "Keep scenes tight.", enabled: true },
    ],
    initialWorldbookGroups: [
      {
        id: "tone",
        name: "Tone Route",
        kind: "exclusive",
        category: "style",
        options: [
          { uid: 1, label: "Noir", enabled: true },
          { uid: 2, label: "Pastoral", enabled: false },
        ],
      },
    ],
    initialGreetings: [
      { index: 0, label: "Rainy Pier", isPrimary: true, rawText: "Rain fell over the docks." },
      { index: 1, label: "High Court", isPrimary: false, rawText: "<style>.x{}</style>Lanterns burned inside the hall." },
    ],
    onOpenStudio: opts?.onOpenStudio,
    onSaveAsGlobalDefault: (_bundle, m) => opts?.onSaveAsGlobalDefault?.(m),
    onResetDefaults: (m) => opts?.onResetDefaults?.(m),
    onSelectGreeting: opts?.onSelectGreeting,
    onConvertGreetingToSeed: opts?.onConvertGreetingToSeed,
  })

  return { mode, variables, outline, branches, switches }
}

describe("keyboard helpers & interactive OpenTUI story keyboard controls", () => {
  test("pure keyboard helper functions handle digit mapping, cyclic indices, and modal refcounting", () => {
    expect(digitKeyToIndex(makeKeyEvent({ name: "1", sequence: "1" }), 4)).toBe(0)
    expect(digitKeyToIndex(makeKeyEvent({ name: "4", sequence: "4" }), 4)).toBe(3)
    expect(digitKeyToIndex(makeKeyEvent({ name: "5", sequence: "5" }), 4)).toBe(-1)
    expect(digitKeyToIndex(makeKeyEvent({ name: "2", sequence: "2", ctrl: true }), 4)).toBe(-1)

    expect(cycleIndex(0, 4, 1)).toBe(1)
    expect(cycleIndex(0, 4, -1)).toBe(3)
    expect(cycleIndex(3, 4, 1)).toBe(0)

    expect(isStoryModalOpen()).toBe(false)
    const releaseA = registerStoryModal()
    const releaseB = registerStoryModal()
    expect(isStoryModalOpen()).toBe(true)
    expect(shouldHandlePanelKeyboard({ container: undefined, currentFocused: null })).toBe(false)
    expect(shouldHandlePanelKeyboard({ container: undefined, currentFocused: null, ignoreModalGuard: true })).toBe(true)
    releaseA()
    releaseA() // idempotent
    expect(isStoryModalOpen()).toBe(true)
    releaseB()
    expect(isStoryModalOpen()).toBe(false)
    expect(shouldHandlePanelKeyboard({ container: undefined, currentFocused: null })).toBe(true)
  })

  test("StoryWorkbench & StorySidebar switch tabs with 1-4 / Tab / Shift+Tab, honor Esc hierarchy, and forward onSelectMode", async () => {
    const bundle = createInteractiveBundle()
    const [activeTab, setActiveTab] = createSignal<StoryPanelTab>("variables")
    const selectedModes: PrimaryMode[] = []
    let closeCalls = 0

    const app = await testRender(
      () => (
        <StoryWorkbench
          bundle={bundle}
          activeTab={activeTab()}
          onTabChange={setActiveTab}
          onSelectMode={(m) => selectedModes.push(m)}
          onClose={() => {
            closeCalls += 1
          }}
        />
      ),
      { width: 112, height: 28, kittyKeyboard: true },
    )
    try {
      await app.renderOnce()
      app.mockInput.pressKey("2")
      await app.renderOnce()
      expect(activeTab()).toBe("outline")

      app.mockInput.pressKey("3")
      await app.renderOnce()
      expect(activeTab()).toBe("branches")

      app.mockInput.pressKey("\t")
      await app.renderOnce()
      expect(activeTab()).toBe("switches")

      app.mockInput.pressKey("\t", { shift: true })
      await app.renderOnce()
      expect(activeTab()).toBe("branches")

      // Open a child confirmation banner on Branches tab -> Esc cancels confirm first, NOT workbench
      app.mockInput.pressKey("d")
      await app.renderOnce()
      expect(bundle.branches.pendingConversion()).toBe("extract_outline")

      app.mockInput.pressEscape()
      await app.renderOnce()
      expect(bundle.branches.pendingConversion()).toBeNull()
      expect(closeCalls).toBe(0)

      // Next Esc with no child sub-prompt closes the workbench
      app.mockInput.pressEscape()
      await app.renderOnce()
      expect(closeCalls).toBe(1)

      // Bug #1: onSelectMode prop is forwarded to ModeTabBar instead of mutating mode directly
      const planTab = app.renderer.root.findDescendantById("opentrope-mode-tab-plan")
      expect(planTab).toBeDefined()
      await app.mockMouse.click(planTab!.x, planTab!.y)
      await app.renderOnce()
      expect(selectedModes).toEqual(["plan"])
    } finally {
      app.renderer.destroy()
    }

    // StorySidebar also supports 1-4 and Tab/Shift+Tab
    const [sidebarTab, setSidebarTab] = createSignal<StoryPanelTab>("variables")
    const sidebarApp = await testRender(
      () => <StorySidebar bundle={bundle} activeTab={sidebarTab()} onTabChange={setSidebarTab} />,
      { width: 48, height: 22, kittyKeyboard: true },
    )
    try {
      await sidebarApp.renderOnce()
      sidebarApp.mockInput.pressKey("4")
      await sidebarApp.renderOnce()
      expect(sidebarTab()).toBe("switches")

      sidebarApp.mockInput.pressKey("\t")
      await sidebarApp.renderOnce()
      expect(sidebarTab()).toBe("variables")
    } finally {
      sidebarApp.renderer.destroy()
    }
  })

  test("VariablePanel supports keyboard nav, P2-9 inline leaf editing with JSON Pointer patch, Esc cancel, and u undo", async () => {
    const patches: Array<{ readonly patch: readonly JsonPatchOperation[]; readonly note?: string }> = []
    let undoCount = 0
    const bundle = createInteractiveBundle({
      onPatchVariables: (patch, note) => {
        patches.push({ patch, note })
      },
      onUndoVariables: () => {
        undoCount += 1
      },
    })

    const app = await testRender(() => <VariablePanel controller={bundle.variables} locale="en" />, {
      width: 100,
      height: 24,
      kittyKeyboard: true,
    })
    try {
      await app.renderOnce()
      // Row 0 is "position" (expandable object). Space collapses and re-expands it.
      expect(bundle.variables.selectedNode()?.path).toBe("position")
      app.mockInput.pressKey(" ")
      await app.renderOnce()
      expect(bundle.variables.selectedNode()?.expanded).toBe(false)
      app.mockInput.pressKey(" ")
      await app.renderOnce()
      expect(bundle.variables.selectedNode()?.expanded).toBe(true)

      // Move down to "position.chapter" (value: 12), press 'e' to open inline edit
      app.mockInput.pressArrow("down")
      await app.renderOnce()
      expect(bundle.variables.selectedNode()?.path).toBe("position.chapter")

      app.mockInput.pressKey("e")
      await app.renderOnce()
      expect(bundle.variables.editingPath()).toBe("position.chapter")
      expect(bundle.variables.editingDraft()).toBe("12")
      expect(app.captureCharFrame()).toContain("Edit position.chapter (/position/chapter)")

      // Edit value to "15" via input draft and press Enter -> dispatches JSON Patch with number 15
      const editInput = app.renderer.root.findDescendantById("opentrope-var-edit-input") as
        | { value: string }
        | undefined
      expect(editInput).toBeDefined()
      editInput!.value = "15"
      bundle.variables.setEditingDraft("15")
      app.mockInput.pressEnter()
      await app.renderOnce()

      expect(bundle.variables.editingPath()).toBeNull()
      expect(patches).toEqual([
        { patch: [{ op: "replace", path: "/position/chapter", value: 15 }], note: "Manual edit" },
      ])

      // Move down to string leaf "position.location", open with Enter, then Esc cancels without patching
      app.mockInput.pressKey("j")
      await app.renderOnce()
      expect(bundle.variables.selectedNode()?.path).toBe("position.location")
      app.mockInput.pressEnter()
      await app.renderOnce()
      expect(bundle.variables.editingPath()).toBe("position.location")

      app.mockInput.pressEscape()
      await app.renderOnce()
      expect(bundle.variables.editingPath()).toBeNull()
      expect(patches).toHaveLength(1)

      // Toggle view mode (v), diff-only filter (c), and trigger undo (u)
      app.mockInput.pressKey("v")
      await app.renderOnce()
      expect(bundle.variables.viewMode()).toBe("table")

      app.mockInput.pressKey("c")
      await app.renderOnce()
      expect(bundle.variables.onlyChanged()).toBe(true)

      app.mockInput.pressKey("u")
      await app.renderOnce()
      expect(undoCount).toBe(1)
    } finally {
      app.renderer.destroy()
    }
  })

  test("OutlineTreePanel supports keyboard navigation, folder collapse/expand, file activation, and filter cycling", async () => {
    const activated: string[] = []
    const bundle = createInteractiveBundle({
      onSelectFile: (rel) => activated.push(rel),
    })

    const app = await testRender(() => <OutlineTreePanel controller={bundle.outline} locale="en" />, {
      width: 96,
      height: 22,
      kittyKeyboard: true,
    })
    try {
      await app.renderOnce()
      const initialRowCount = bundle.outline.rows().length
      // Row 0 is Settings root directory -> Space collapses it
      app.mockInput.pressKey(" ")
      await app.renderOnce()
      expect(bundle.outline.rows().length).toBeLessThan(initialRowCount)
      app.mockInput.pressKey(" ")
      await app.renderOnce()
      expect(bundle.outline.rows().length).toBe(initialRowCount)

      // Cycle category filter with 'f': all -> settings -> outline -> chapters
      app.mockInput.pressKey("f")
      expect(bundle.outline.categoryFilter()).toBe("settings")
      app.mockInput.pressKey("f")
      expect(bundle.outline.categoryFilter()).toBe("outline")
      app.mockInput.pressKey("f")
      expect(bundle.outline.categoryFilter()).toBe("chapters")
      await app.renderOnce()

      // Move down to Chapter-01.md and press Enter -> activates file
      app.mockInput.pressArrow("down")
      app.mockInput.pressEnter()
      await app.renderOnce()
      expect(activated).toEqual(["正文/Chapter-01.md"])
    } finally {
      app.renderer.destroy()
    }
  })

  test("FloorBranchPanel supports keyboard navigation, swipes, P1-5 LLM confirmation (with & without model), rollback, fork & merge", async () => {
    const conversions: FloorConversionRequest[] = []
    const bundle = createInteractiveBundle({
      onConversionAction: (req) => conversions.push(req),
      distillModel: "openai/gpt-4.1-mini",
      polishModel: null,
    })

    const app = await testRender(() => <FloorBranchPanel controller={bundle.branches} locale="en" />, {
      width: 112,
      height: 26,
      kittyKeyboard: true,
    })
    try {
      await app.renderOnce()
      // Move down to floor #2 (has 3 swipes) and swipe right/left with arrow keys
      app.mockInput.pressArrow("down")
      await app.renderOnce()
      expect(bundle.branches.selectedFloor()?.floor.nodeId).toBe("f2")

      app.mockInput.pressArrow("right")
      await app.renderOnce()
      expect(bundle.branches.selectedFloor()?.activeSwipeIndex).toBe(1)
      expect(app.captureCharFrame()).toContain("2/3")

      app.mockInput.pressArrow("left")
      await app.renderOnce()
      expect(bundle.branches.selectedFloor()?.activeSwipeIndex).toBe(0)

      // P1-5 Distill confirmation with configured planner model -> Enter runs LLM (useLlm: true)
      app.mockInput.pressKey("d")
      await app.renderOnce()
      const distillConfirmFrame = app.captureCharFrame()
      expect(distillConfirmFrame).toContain("Distill Outline with planner model: openai/gpt-4.1-mini")
      expect(distillConfirmFrame).toContain("[Enter: LLM]")
      expect(distillConfirmFrame).toContain("[D: Local rules]")
      expect(conversions).toHaveLength(0)

      app.mockInput.pressEnter()
      await app.renderOnce()
      expect(conversions).toHaveLength(1)
      expect(conversions[0]).toMatchObject({ kind: "extract_outline", useLlm: true })

      // Press d then D -> runs local deterministic rules (useLlm: false)
      app.mockInput.pressKey("d")
      await app.renderOnce()
      app.mockInput.pressKey("d")
      await app.renderOnce()
      expect(conversions).toHaveLength(2)
      expect(conversions[1]).toMatchObject({ kind: "extract_outline", useLlm: false })

      // P1-5 Polish confirmation when NO main model is configured -> states local rules clearly, Enter sends useLlm: false
      app.mockInput.pressKey("p")
      await app.renderOnce()
      const polishNoModelFrame = app.captureCharFrame()
      expect(polishNoModelFrame).toContain("No main model configured")
      expect(polishNoModelFrame).toContain("local deterministic rules")
      app.mockInput.pressEnter()
      await app.renderOnce()
      expect(conversions).toHaveLength(3)
      expect(conversions[2]).toMatchObject({ kind: "polish_chapter", useLlm: false })

      // Merge variables shortcut 'm'
      app.mockInput.pressKey("m")
      await app.renderOnce()
      expect(conversions).toHaveLength(4)
      expect(conversions[3].kind).toBe("merge_variables")

      // Rollback shortcut 'r' -> opens confirm, Esc cancels, 'r' + Enter confirms
      app.mockInput.pressKey("r")
      await app.renderOnce()
      expect(bundle.branches.pendingRollbackFloor()).toBe(2)
      app.mockInput.pressEscape()
      await app.renderOnce()
      expect(bundle.branches.pendingRollbackFloor()).toBeNull()

      app.mockInput.pressArrow("up") // floor #1
      app.mockInput.pressKey("r")
      await app.renderOnce()
      app.mockInput.pressEnter()
      await app.renderOnce()
      expect(bundle.branches.floors()).toHaveLength(1)

      // Fork shortcut 'f' forks from snapshot
      app.mockInput.pressKey("f")
      await app.renderOnce()
      expect(bundle.branches.branches().length).toBe(3)
    } finally {
      app.renderer.destroy()
    }
  })

  test("SwitchPanel opens Preset Studio on Enter and o keys", async () => {
    let opens = 0
    const bundle = createInteractiveBundle({
      onOpenStudio: () => {
        opens += 1
      },
    })

    const app = await testRender(() => <SwitchPanel controller={bundle.switches!} locale="en" />, {
      width: 96,
      height: 18,
      kittyKeyboard: true,
    })
    try {
      await app.renderOnce()
      app.mockInput.pressEnter()
      app.mockInput.pressKey("o")
      await app.renderOnce()
      expect(opens).toBe(2)
    } finally {
      app.renderer.destroy()
    }
  })

  test("PresetStudio supports full keyboard control, greeting cycling & Ch.1 seed conversion, and blocks underlying StoryWorkbench keys", async () => {
    const savedGlobals: string[] = []
    const resets: string[] = []
    const selectedGreetings: number[] = []
    const seeds: Chapter1SeedPayload[] = []
    let studioClosed = 0
    let workbenchClosed = 0

    const bundle = createInteractiveBundle({
      onSaveAsGlobalDefault: (m) => savedGlobals.push(m),
      onResetDefaults: (m) => resets.push(m),
      onSelectGreeting: (g) => selectedGreetings.push(g.index),
      onConvertGreetingToSeed: (payload) => seeds.push(payload),
    })

    const [wbTab, setWbTab] = createSignal<StoryPanelTab>("variables")

    // Mount BOTH StoryWorkbench and PresetStudio simultaneously to verify modal isolation
    const app = await testRender(
      () => (
        <box flexDirection="column">
          <StoryWorkbench
            bundle={bundle}
            activeTab={wbTab()}
            onTabChange={setWbTab}
            onClose={() => {
              workbenchClosed += 1
            }}
          />
          <PresetStudio
            controller={bundle.switches!}
            locale="en"
            onClose={() => {
              studioClosed += 1
            }}
          />
        </box>
      ),
      { width: 116, height: 34, kittyKeyboard: true },
    )
    try {
      await app.renderOnce()
      expect(isStoryModalOpen()).toBe(true)

      // Toggle first prompt row with Space
      const initialEnabled = bundle.switches!.pagedPromptRows()[0].effectiveEnabled
      app.mockInput.pressKey(" ")
      await app.renderOnce()
      expect(bundle.switches!.pagedPromptRows()[0].effectiveEnabled).toBe(!initialEnabled)

      // Switch sub-tabs with 1-4 and Tab; underlying StoryWorkbench tab MUST stay untouched!
      app.mockInput.pressKey("4")
      await app.renderOnce()
      expect(bundle.switches!.subTab()).toBe("worldbook")
      expect(wbTab()).toBe("variables")

      // Navigate worldbook options with ↓ and toggle with Space (Noir -> Pastoral)
      app.mockInput.pressArrow("down")
      app.mockInput.pressKey(" ")
      await app.renderOnce()
      expect(bundle.switches!.worldbookGroups()[0].options[1].enabled).toBe(true)

      // Cycle alternate greetings with → / ← and convert to Ch.1 outline seed with 's'
      app.mockInput.pressArrow("right")
      await app.renderOnce()
      expect(bundle.switches!.selectedGreetingIndex()).toBe(1)
      expect(selectedGreetings).toEqual([1])

      app.mockInput.pressKey("s")
      await app.renderOnce()
      expect(seeds).toHaveLength(1)
      expect(seeds[0].greetingIndex).toBe(1)
      expect(seeds[0].cleanSeedText).toBe("Lanterns burned inside the hall.")

      // Cycle overlay mode (m), save global default (g), reset defaults (r)
      app.mockInput.pressKey("m")
      await app.renderOnce()
      expect(bundle.switches!.activeOverlayMode()).toBe("tavern")

      app.mockInput.pressKey("g")
      app.mockInput.pressKey("r")
      await app.renderOnce()
      expect(savedGlobals).toEqual(["tavern"])
      expect(resets).toEqual(["tavern"])

      // Esc closes PresetStudio ONLY, never the underlying StoryWorkbench
      app.mockInput.pressEscape()
      await app.renderOnce()
      expect(studioClosed).toBe(1)
      expect(workbenchClosed).toBe(0)
    } finally {
      app.renderer.destroy()
    }
    expect(isStoryModalOpen()).toBe(false)
  })
})
