import type {
  ChapterSnapshotDto,
  FloorMessageDto,
  JsonPatchOperationDto,
  MergeBranchStrategyInput,
  StoryTreeEntryDto,
} from "@opencode/client/opentrope"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { Option, Schema } from "effect"
import { createMemo, createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { BranchDagView } from "./branch-dag-view"
import { isCardAssetPath, isLorebookAssetPath, isManuscriptEditablePath } from "./chapter-editor-state"
import { extractHtmlFromFloorOutput } from "./csp-bridge"
import { TavernHtmlSandbox } from "./html-sandbox"
import { toSafeJsonVariables, useStoryRuntime } from "./runtime"

type WorkbenchTab = "variables" | "outline" | "branches" | "switches"

type BranchesViewMode = "list" | "tree"

const decodeJsonValue = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))

const isJsonString = Schema.is(Schema.String)

const isJsonRecord = Schema.is(Schema.Record(Schema.String, Schema.Json))

function parseInputToJson(raw: string): Schema.Json {
  const trimmed = raw.trim()

  if (trimmed === "") return ""

  const decoded = Option.getOrUndefined(decodeJsonValue(trimmed))

  if (decoded !== undefined) return decoded

  return raw
}

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1")
}

function formatJsonLeaf(value: Schema.Json): string {
  if (isJsonString(value)) return value

  return JSON.stringify(value)
}

function VariableNodeRow(props: {
  readonly name: string
  readonly pointer: string
  readonly value: Schema.Json
  readonly depth: number
  readonly onEdit: (pointer: string, nextValue: Schema.Json) => void
  readonly onDelete: (pointer: string) => void
}) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [expanded, setExpanded] = createSignal(props.depth < 2)
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal("")

  const isContainer = () => isJsonRecord(props.value) || Array.isArray(props.value)

  const childEntries = createMemo<ReadonlyArray<readonly [string, Schema.Json]>>(() => {
    const current = props.value

    if (Array.isArray(current)) return current.map((item, idx) => [String(idx), item] as const)

    if (isJsonRecord(current)) return Object.entries(current)

    return []
  })

  const startEdit = () => {
    setDraft(isJsonString(props.value) ? props.value : JSON.stringify(props.value))
    setEditing(true)
  }

  const commitEdit = () => {
    setEditing(false)
    props.onEdit(props.pointer, parseInputToJson(draft()))
  }

  return (
    <div style={{ "padding-left": `${props.depth * 12}px` }} class="flex flex-col gap-1">
      <div data-slot="story-row">
        <div class="flex items-center gap-1 min-w-0 flex-1">
          <Show
            when={isContainer()}
            fallback={<span class="w-4 inline-block shrink-0" />}
          >
            <ui.IconButton
              icon={expanded() ? "chevron-down" : "chevron-right"}
              size="small"
              label={props.name}
              onClick={() => setExpanded((prev) => !prev)}
            />
          </Show>
          <span data-slot="story-mono" class="font-medium shrink-0">
            {props.name}
          </span>
          <Show when={!isContainer() && !editing()}>
            <span class="text-v2-text-text-muted shrink-0">:</span>
            <span data-slot="story-mono" class="truncate text-v2-text-text-muted">
              {formatJsonLeaf(props.value)}
            </span>
          </Show>
          <Show when={isContainer()}>
            <span class="text-12-regular text-v2-text-text-muted">
              ({childEntries().length})
            </span>
          </Show>
        </div>

        <Show when={!editing()}>
          <div class="flex items-center gap-1 shrink-0">
            <Show when={!isContainer()}>
              <ui.IconButton icon="edit" size="small" label={runtime.t("common.edit")} onClick={startEdit} />
            </Show>
            <ui.IconButton
              icon="trash"
              size="small"
              label={runtime.t("common.delete")}
              onClick={() => props.onDelete(props.pointer)}
            />
          </div>
        </Show>
      </div>

      <Show when={editing()}>
        <div class="flex items-center gap-1.5 pl-4">
          <ui.TextInput
            label={props.pointer}
            value={draft()}
            onInput={setDraft}
            onSubmit={commitEdit}
            class="flex-1"
          />
          <ui.Button size="small" variant="contrast" onClick={commitEdit}>
            {runtime.t("common.save")}
          </ui.Button>
          <ui.Button size="small" variant="ghost" onClick={() => setEditing(false)}>
            {runtime.t("common.cancel")}
          </ui.Button>
        </div>
      </Show>

      <Show when={isContainer() && expanded()}>
        <For each={childEntries()}>
          {([childKey, childVal]) => (
            <VariableNodeRow
              name={childKey}
              pointer={`${props.pointer}/${escapePointerSegment(childKey)}`}
              value={childVal}
              depth={props.depth + 1}
              onEdit={props.onEdit}
              onDelete={props.onDelete}
            />
          )}
        </For>
      </Show>
    </div>
  )
}

function OutlineNodeRow(props: {
  readonly entry: StoryTreeEntryDto
  readonly session: MountedSession
  readonly snapshotsByChapter: ReadonlyMap<number, ChapterSnapshotDto>
}) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [expanded, setExpanded] = createSignal(props.entry.depth < 2)

  const matchedSnapshot = createMemo(() => {
    if (props.entry.category !== "chapter" || props.entry.orderKey === undefined) return undefined

    return props.snapshotsByChapter.get(props.entry.orderKey)
  })

  const openEntry = () => {
    const rel = props.entry.relativePath

    if (isManuscriptEditablePath(rel) || props.entry.category === "chapter" || props.entry.category.startsWith("outline_")) {
      runtime.openChapterEditor(rel, props.session)

      return
    }

    if (props.entry.badge === "card" || isCardAssetPath(rel)) {
      runtime.openStudio({ tab: "cards", assetPath: rel })

      return
    }

    if (props.entry.badge === "lorebook" || isLorebookAssetPath(rel)) {
      runtime.openStudio({ tab: "lorebooks", assetPath: rel })

      return
    }

    runtime.openWorkspaceFile(rel, props.session)
  }

  const openEntryTitle = () => {
    const rel = props.entry.relativePath

    if (isManuscriptEditablePath(rel) || props.entry.category === "chapter" || props.entry.category.startsWith("outline_")) {
      return runtime.t("workbench.outline.openEditor")
    }

    if (props.entry.badge === "card" || isCardAssetPath(rel)) {
      return runtime.t("workbench.outline.openCardStudio")
    }

    if (props.entry.badge === "lorebook" || isLorebookAssetPath(rel)) {
      return runtime.t("workbench.outline.openLorebookStudio")
    }

    return runtime.t("workbench.outline.openFile")
  }

  return (
    <div style={{ "padding-left": `${props.entry.depth * 12}px` }} class="flex flex-col gap-1">
      <div data-slot="story-row">
        <Show
          when={props.entry.kind === "directory"}
          fallback={
            <button
              type="button"
              class="flex items-center gap-1.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer text-v2-text-text-base hover:text-v2-text-text-accent"
              onClick={openEntry}
              title={openEntryTitle()}
            >
              <ui.Icon
                name={
                  isManuscriptEditablePath(props.entry.relativePath)
                    ? "pencil-line"
                    : props.entry.badge === "card" || isCardAssetPath(props.entry.relativePath)
                      ? "credit-card"
                      : "file-document"
                }
                size="small"
              />
              <span class="truncate">{props.entry.title || props.entry.name}</span>
            </button>
          }
        >
          <button
            type="button"
            class="flex items-center gap-1.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer font-medium text-v2-text-text-base"
            onClick={() => setExpanded((prev) => !prev)}
          >
            <ui.Icon name={expanded() ? "chevron-down" : "chevron-right"} size="small" />
            <ui.Icon name="folder" size="small" />
            <span class="truncate">{props.entry.title || props.entry.name}</span>
          </button>
        </Show>

        <div class="flex items-center gap-1.5 shrink-0">
          <Show when={props.entry.charCount !== undefined && props.entry.charCount > 0}>
            <span class="text-12-regular text-v2-text-text-muted tabular-nums">
              {props.entry.charCount}
            </span>
          </Show>
          <Show when={matchedSnapshot()}>
            {(snap) => (
              <span
                data-slot="story-badge"
                title={runtime.t("workbench.outline.snapshot", { id: snap().snapshotId })}
              >
                #{snap().snapshotId.slice(0, 7)}
              </span>
            )}
          </Show>
        </div>
      </div>

      <Show when={props.entry.kind === "directory" && expanded() && props.entry.children}>
        <For each={props.entry.children ?? []}>
          {(child) => (
            <OutlineNodeRow
              entry={child}
              session={props.session}
              snapshotsByChapter={props.snapshotsByChapter}
            />
          )}
        </For>
      </Show>
    </div>
  )
}

export default function StoryWorkbenchPanel(props: { readonly session: MountedSession }) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [tab, setTab] = createSignal<WorkbenchTab>("variables")
  const [branchesView, setBranchesView] = createSignal<BranchesViewMode>("list")
  const [busy, setBusy] = createSignal(false)
  const [varForm, setVarForm] = createStore({ path: "", value: "" })
  const [mergeStrategy, setMergeStrategy] = createSignal<MergeBranchStrategyInput>("three_way")

  onMount(() => {
    void runtime.refreshAll()
  })

  const rootVariables = createMemo(() => toSafeJsonVariables(runtime.data.state))
  const variableEntries = createMemo(() => Object.entries(rootVariables()))

  const snapshotsByChapter = createMemo(() => {
    const map = new Map<number, ChapterSnapshotDto>()

    for (const snap of runtime.data.branches?.chapterSnapshots ?? []) {
      map.set(snap.chapterNumber, snap)
    }

    return map
  })

  const activeBranchId = createMemo(() => runtime.data.branches?.activeBranchId ?? "main")
  const branches = createMemo(() => runtime.data.branches?.branches ?? [])
  const floors = createMemo(() => runtime.data.branches?.floors ?? [])

  const applyVarPatch = async (operations: readonly JsonPatchOperationDto[]) => {
    setBusy(true)
    await runtime.patchVariables(operations, "workbench-edit").finally(() => setBusy(false))
  }

  const addVariable = async () => {
    const rawPath = varForm.path.trim()

    if (!rawPath) return
    const pointer = rawPath.startsWith("/") ? rawPath : `/${rawPath}`

    const ok = await runtime.patchVariables(
      [{ op: "add", path: pointer, value: parseInputToJson(varForm.value) }],
      "workbench-add",
    )

    if (ok) setVarForm({ path: "", value: "" })
  }

  const switchBranch = async (branchId: string) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .switchBranch({ dir: props.session.directory, branchId })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        ctx.toast.show({
          variant: "success",
          title: runtime.t("workbench.branches.switched", { branch: res.branch.name }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const forkBranch = async (fromSnapshotId?: string) => {
    const api = runtime.client()

    if (!api) return

    const name = await ctx.dialogs.prompt({
      title: runtime.t("workbench.branches.fork"),
      description: runtime.t("workbench.branches.forkPrompt"),
      placeholder: runtime.t("workbench.branches.forkPlaceholder"),
    })

    if (!name?.trim()) return
    setBusy(true)

    await api
      .forkBranch({
        dir: props.session.directory,
        fromBranchId: activeBranchId(),
        fromSnapshotId,
        branchName: name.trim(),
      })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        ctx.toast.show({
          variant: "success",
          title: runtime.t("workbench.branches.forked", { branch: res.branch.name }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const swipeFloor = async (floor: FloorMessageDto, delta: number) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .swipeFloor({ dir: props.session.directory, branchId: activeBranchId(), nodeId: floor.nodeId, delta })
      .then(() => Promise.all([runtime.refreshBranches(), runtime.refreshState()]))
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const rollbackToFloor = async (floorIndex: number) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .rollbackBranch({
        dir: props.session.directory,
        branchId: activeBranchId(),
        targetFloorIndex: floorIndex,
      })
      .then(async () => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        ctx.toast.show({
          variant: "success",
          title: runtime.t("workbench.branches.rolledBack", { branch: activeBranchId() }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const distillRange = async () => {
    const api = runtime.client()
    const list = floors()

    if (!api || list.length === 0) return

    const fromFloor = list[0]?.floorIndex ?? 1
    const toFloor = list[list.length - 1]?.floorIndex ?? fromFloor
    const plannerModel = runtime.data.slots?.effectiveSlots.planner ?? runtime.data.slots?.effectiveSlots.main ?? "default"

    const ok = await ctx.dialogs.confirm({
      title: runtime.t("workbench.branches.confirmDistillTitle"),
      description: runtime.t("workbench.branches.confirmDistillBody", {
        from: fromFloor,
        to: toFloor,
        model: plannerModel,
      }),
      confirm: runtime.t("workbench.branches.distill"),
    })

    if (!ok) return
    setBusy(true)

    await api
      .distillFloors({
        dir: props.session.directory,
        branchId: activeBranchId(),
        fromFloor,
        toFloor,
        useLlm: true,
      })
      .then(async (res) => {
        await runtime.refreshOutline()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("workbench.branches.distillDone", { path: res.outlinePath }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const polishRange = async () => {
    const api = runtime.client()
    const list = floors()

    if (!api || list.length === 0) return

    const fromFloor = list[0]?.floorIndex ?? 1
    const toFloor = list[list.length - 1]?.floorIndex ?? fromFloor
    const mainModel = runtime.data.slots?.effectiveSlots.main ?? "default"

    const ok = await ctx.dialogs.confirm({
      title: runtime.t("workbench.branches.confirmPolishTitle"),
      description: runtime.t("workbench.branches.confirmPolishBody", {
        from: fromFloor,
        to: toFloor,
        model: mainModel,
      }),
      confirm: runtime.t("workbench.branches.polish"),
    })

    if (!ok) return
    setBusy(true)

    await api
      .polishFloors({
        dir: props.session.directory,
        branchId: activeBranchId(),
        fromFloor,
        toFloor,
        useLlm: true,
      })
      .then(async (res) => {
        await Promise.all([runtime.refreshOutline(), runtime.refreshBranches()])
        ctx.toast.show({
          variant: "success",
          title: runtime.t("workbench.branches.polishDone", { path: res.chapterPath }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const mergeActiveBranch = async () => {
    const api = runtime.client()
    const branch = branches().find((item) => item.id === activeBranchId())

    if (!api || !branch || branch.isMain) return
    setBusy(true)

    await api
      .mergeBranch({
        dir: props.session.directory,
        branchId: branch.id,
        strategy: mergeStrategy(),
      })
      .then(async (res) => {
        await Promise.all([runtime.refreshBranches(), runtime.refreshState()])
        ctx.toast.show({
          variant: "success",
          title: runtime.t("workbench.branches.merged", {
            branch: branch.name,
            count: res.mergedPaths.length,
          }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const selectGreeting = async (index: number) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .updateSwitchOverlay({ dir: props.session.directory, selectedGreetingIndex: index })
      .then(() => runtime.refreshSwitches())
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const activeBranchInfo = createMemo(() => branches().find((item) => item.id === activeBranchId()))

  return (
    <div data-component="story-workbench">
      <div data-component="story-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          data-slot="story-tab"
          data-active={tab() === "variables" ? "true" : "false"}
          onClick={() => setTab("variables")}
        >
          {runtime.t("workbench.tab.variables")}
        </button>
        <button
          type="button"
          role="tab"
          data-slot="story-tab"
          data-active={tab() === "outline" ? "true" : "false"}
          onClick={() => setTab("outline")}
        >
          {runtime.t("workbench.tab.outline")}
        </button>
        <button
          type="button"
          role="tab"
          data-slot="story-tab"
          data-active={tab() === "branches" ? "true" : "false"}
          onClick={() => setTab("branches")}
        >
          {runtime.t("workbench.tab.branches")}
        </button>
        <button
          type="button"
          role="tab"
          data-slot="story-tab"
          data-active={tab() === "switches" ? "true" : "false"}
          onClick={() => setTab("switches")}
        >
          {runtime.t("workbench.tab.switches")}
        </button>
        <div class="ml-auto flex items-center gap-1">
          <ui.IconButton
            icon="refresh"
            size="small"
            label={runtime.t("common.refresh")}
            onClick={() => void runtime.refreshAll()}
          />
        </div>
      </div>

      <div data-slot="story-panel-body" data-scrollable>
        <Switch>
          <Match when={tab() === "variables"}>
            <div data-slot="story-row">
              <span
                data-slot="story-badge"
                data-tone={runtime.data.xbgetvarMapDetected ? "success" : undefined}
              >
                {runtime.data.xbgetvarMapDetected
                  ? runtime.t("workbench.vars.xbgetvarPresent")
                  : runtime.t("workbench.vars.xbgetvarAbsent")}
              </span>
              <ui.Button
                size="small"
                variant="neutral"
                icon="outline-undo"
                disabled={busy()}
                onClick={() => void runtime.undoVariables()}
              >
                {runtime.t("workbench.vars.undo")}
              </ui.Button>
            </div>

            <div data-slot="story-card">
              <div class="grid grid-cols-1 gap-2">
                <ui.TextInput
                  label={runtime.t("workbench.vars.addPath")}
                  placeholder={runtime.t("workbench.vars.addPathPlaceholder")}
                  value={varForm.path}
                  onInput={(value) => setVarForm("path", value)}
                />
                <ui.TextInput
                  label={runtime.t("workbench.vars.addValue")}
                  placeholder={runtime.t("workbench.vars.addValuePlaceholder")}
                  value={varForm.value}
                  onInput={(value) => setVarForm("value", value)}
                  onSubmit={() => void addVariable()}
                />
              </div>
              <div>
                <ui.Button size="small" variant="contrast" icon="plus" disabled={busy()} onClick={() => void addVariable()}>
                  {runtime.t("workbench.vars.addAction")}
                </ui.Button>
              </div>
            </div>

            <div data-slot="story-card">
              <Show
                when={variableEntries().length > 0}
                fallback={
                  <div class="text-12-regular text-v2-text-text-muted">{runtime.t("workbench.vars.empty")}</div>
                }
              >
                <For each={variableEntries()}>
                  {([key, value]) => (
                    <VariableNodeRow
                      name={key}
                      pointer={`/${escapePointerSegment(key)}`}
                      value={value}
                      depth={0}
                      onEdit={(pointer, nextValue) =>
                        void applyVarPatch([{ op: "replace", path: pointer, value: nextValue }])
                      }
                      onDelete={(pointer) => void applyVarPatch([{ op: "remove", path: pointer }])}
                    />
                  )}
                </For>
              </Show>
            </div>
          </Match>

          <Match when={tab() === "outline"}>
            <div data-slot="story-row">
              <Show
                when={runtime.data.outline?.summary}
                fallback={<span />}
              >
                {(summary) => (
                  <div class="text-12-regular text-v2-text-text-muted">
                    {runtime.t("workbench.outline.stats", {
                      chapters: summary().chapterCount,
                      chars: summary().totalChapterChars,
                      outlines: summary().outlineCount,
                    })}
                  </div>
                )}
              </Show>
              <ui.Button
                size="small"
                variant="neutral"
                icon="pencil-line"
                onClick={() => runtime.openChapterEditor(undefined, props.session)}
              >
                {runtime.t("workbench.outline.launchEditor")}
              </ui.Button>
            </div>

            <div data-slot="story-card">
              <Show
                when={(runtime.data.outline?.roots.length ?? 0) > 0}
                fallback={
                  <div class="text-12-regular text-v2-text-text-muted">{runtime.t("workbench.outline.empty")}</div>
                }
              >
                <For each={runtime.data.outline?.roots ?? []}>
                  {(entry) => (
                    <OutlineNodeRow
                      entry={entry}
                      session={props.session}
                      snapshotsByChapter={snapshotsByChapter()}
                    />
                  )}
                </For>
              </Show>
            </div>
          </Match>

          <Match when={tab() === "branches"}>
            <div data-slot="story-row">
              <div data-slot="story-mode-group" role="tablist" aria-label={runtime.t("branchDag.viewToggleLabel")}>
                <button
                  type="button"
                  role="tab"
                  data-slot="story-mode-btn"
                  data-active={branchesView() === "list" ? "true" : "false"}
                  onClick={() => setBranchesView("list")}
                >
                  {runtime.t("branchDag.viewList")}
                </button>
                <button
                  type="button"
                  role="tab"
                  data-slot="story-mode-btn"
                  data-active={branchesView() === "tree" ? "true" : "false"}
                  onClick={() => setBranchesView("tree")}
                >
                  {runtime.t("branchDag.viewTree")}
                </button>
              </div>

              <Show when={branchesView() === "tree"}>
                <ui.Button
                  size="small"
                  variant="neutral"
                  icon="expand"
                  onClick={() => runtime.openBranchDag(props.session)}
                >
                  {runtime.t("branchDag.expandWide")}
                </ui.Button>
              </Show>
            </div>

            <Show
              when={branchesView() === "tree"}
              fallback={
                <>
                  <div data-slot="story-card">
              <div data-slot="story-row">
                <span class="font-medium">{runtime.t("workbench.branches.active")}</span>
                <ui.Button size="small" variant="neutral" icon="fork" disabled={busy()} onClick={() => void forkBranch()}>
                  {runtime.t("workbench.branches.fork")}
                </ui.Button>
              </div>

              <Show when={branches().length > 0}>
                <ui.Select
                  label={runtime.t("workbench.branches.active")}
                  options={branches().map((branch) => ({
                    value: branch.id,
                    label: `${branch.name}${branch.isMain ? " (main)" : ""} · ${branch.floorCount}`,
                  }))}
                  value={activeBranchId()}
                  onChange={(branchId) => void switchBranch(branchId)}
                />
              </Show>

              <div class="flex flex-wrap gap-1.5">
                <ui.Button
                  size="small"
                  variant="neutral"
                  disabled={busy() || floors().length === 0}
                  onClick={() => void distillRange()}
                >
                  {runtime.t("workbench.branches.distill")}
                </ui.Button>
                <ui.Button
                  size="small"
                  variant="neutral"
                  disabled={busy() || floors().length === 0}
                  onClick={() => void polishRange()}
                >
                  {runtime.t("workbench.branches.polish")}
                </ui.Button>
              </div>

              <Show when={activeBranchInfo() && !activeBranchInfo()?.isMain}>
                <div data-slot="story-row">
                  <ui.Select<MergeBranchStrategyInput>
                    label={runtime.t("workbench.branches.mergeStrategy")}
                    options={[
                      { value: "three_way", label: "3-way" },
                      { value: "prefer_branch", label: "Prefer Branch" },
                      { value: "prefer_main", label: "Prefer Main" },
                    ]}
                    value={mergeStrategy()}
                    onChange={setMergeStrategy}
                  />
                  <ui.Button size="small" variant="contrast" disabled={busy()} onClick={() => void mergeActiveBranch()}>
                    {runtime.t("workbench.branches.merge")}
                  </ui.Button>
                </div>
              </Show>
            </div>

            <Show
              when={floors().length > 0}
              fallback={
                <div data-slot="story-card" class="text-12-regular text-v2-text-text-muted">
                  {runtime.t("workbench.branches.floorsEmpty")}
                </div>
              }
            >
              <For each={floors()}>
                {(floor) => {
                  const activeText = () => floor.swipes[floor.activeSwipeIndex] ?? floor.swipes[0] ?? ""
                  const htmlWidget = createMemo(() => extractHtmlFromFloorOutput(activeText()))

                  return (
                    <div data-slot="story-card">
                      <div data-slot="story-row">
                        <span class="font-medium truncate">
                          #{floor.floorIndex} · {floor.speaker}
                        </span>
                        <div class="flex items-center gap-1 shrink-0">
                          <Show when={floor.swipes.length > 1}>
                            <ui.IconButton
                              icon="chevron-left"
                              size="small"
                              label={runtime.t("workbench.branches.swipePrev")}
                              disabled={busy()}
                              onClick={() => void swipeFloor(floor, -1)}
                            />
                            <span class="text-12-regular tabular-nums text-v2-text-text-muted">
                              {floor.activeSwipeIndex + 1}/{floor.swipes.length}
                            </span>
                            <ui.IconButton
                              icon="chevron-right"
                              size="small"
                              label={runtime.t("workbench.branches.swipeNext")}
                              disabled={busy()}
                              onClick={() => void swipeFloor(floor, 1)}
                            />
                          </Show>
                          <ui.Tooltip value={runtime.t("workbench.branches.fork")}>
                            <ui.IconButton
                              icon="fork"
                              size="small"
                              label={runtime.t("workbench.branches.fork")}
                              disabled={busy()}
                              onClick={() => void forkBranch(floor.nodeId)}
                            />
                          </ui.Tooltip>
                          <ui.Tooltip value={runtime.t("workbench.branches.rollback")}>
                            <ui.IconButton
                              icon="outline-undo"
                              size="small"
                              label={runtime.t("workbench.branches.rollback")}
                              disabled={busy()}
                              onClick={() => void rollbackToFloor(floor.floorIndex)}
                            />
                          </ui.Tooltip>
                        </div>
                      </div>

                      <div class="text-12-regular whitespace-pre-wrap break-words">
                        {activeText().slice(0, 420)}
                      </div>

                      <Show when={htmlWidget()}>
                        {(html) => (
                          <TavernHtmlSandbox
                            html={html()}
                            session={props.session}
                            characterName={floor.speaker}
                            floorIndex={floor.floorIndex}
                          />
                        )}
                      </Show>
                    </div>
                  )
                }}
              </For>
            </Show>
                </>
              }
            >
              <BranchDagView
                session={props.session}
                compact={true}
                hideExpandAction={true}
                onExpand={() => runtime.openBranchDag(props.session)}
              />
            </Show>
          </Match>

          <Match when={tab() === "switches"}>
            <div data-slot="story-card">
              <div data-slot="story-row">
                <div class="flex flex-col min-w-0">
                  <span class="text-12-regular text-v2-text-text-muted">
                    {runtime.t("workbench.switches.activePreset")}
                  </span>
                  <span class="font-medium truncate">
                    {runtime.data.switches?.preset?.name ?? runtime.t("header.noPreset")}
                  </span>
                </div>
                <ui.Button size="small" variant="contrast" icon="sliders" onClick={() => runtime.openStudio()}>
                  {runtime.t("workbench.switches.openStudio")}
                </ui.Button>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <ui.Button
                  size="small"
                  variant="neutral"
                  icon="credit-card"
                  onClick={() => runtime.openStudio({ tab: "cards" })}
                >
                  {runtime.t("workbench.switches.openCards")}
                </ui.Button>
                <ui.Button
                  size="small"
                  variant="neutral"
                  icon="file-document"
                  onClick={() => runtime.openStudio({ tab: "lorebooks" })}
                >
                  {runtime.t("workbench.switches.openLorebooks")}
                </ui.Button>
              </div>
            </div>

            <div data-slot="story-card">
              <div class="font-medium">{runtime.t("workbench.switches.greetings")}</div>
              <Show
                when={(runtime.data.switches?.greetings.length ?? 0) > 0}
                fallback={
                  <div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.greetings.empty")}</div>
                }
              >
                <ui.Select
                  label={runtime.t("workbench.switches.greetings")}
                  options={(runtime.data.switches?.greetings ?? []).map((greeting) => ({
                    value: String(greeting.index),
                    label: greeting.isPrimary
                      ? `${runtime.t("studio.greetings.primary")}: ${greeting.label}`
                      : `${runtime.t("studio.greetings.alternate", { index: greeting.index })}: ${greeting.label}`,
                  }))}
                  value={String(runtime.data.switches?.selectedGreetingIndex ?? 0)}
                  onChange={(value) => void selectGreeting(Number.parseInt(value, 10) || 0)}
                />
              </Show>
            </div>

            <div data-slot="story-card">
              <div class="font-medium">{runtime.t("workbench.switches.lorebookGroups")}</div>
              <Show
                when={(runtime.data.switches?.worldbookGroups.length ?? 0) > 0}
                fallback={
                  <div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.lorebook.empty")}</div>
                }
              >
                <For each={runtime.data.switches?.worldbookGroups ?? []}>
                  {(group) => (
                    <div class="flex flex-col gap-1">
                      <div class="text-12-medium">{group.name}</div>
                      <div class="flex flex-wrap gap-1">
                        <For each={group.options}>
                          {(opt) => {
                            const overrides = runtime.data.switches?.worldbookOverrides
                            const key = String(opt.uid)

                            const isEnabled =
                              overrides && Object.hasOwn(overrides, key) ? overrides[key] : opt.enabled

                            return (
                              <span
                                data-slot="story-badge"
                                data-tone={isEnabled ? "success" : undefined}
                              >
                                {opt.label}
                              </span>
                            )
                          }}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  )
}
