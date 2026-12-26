import type { OverlayProfileMode } from "@opencode/client/opentrope"
import { usePlugin, type MountedSession, type UiMenuEntry } from "@opencode/plugin/gui"
import { createMemo, For, Show } from "solid-js"
import { useStoryRuntime } from "./runtime"

const STORY_MODES: readonly OverlayProfileMode[] = ["plan", "write", "tavern", "build"]

export interface StoryHeaderSlotProps {
  readonly session: MountedSession
  readonly active: boolean
  readonly compact: boolean
}

export function StoryHeaderSlot(props: StoryHeaderSlotProps) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const currentMode = createMemo<OverlayProfileMode>(() => runtime.activeMode())
  const activeBranch = createMemo(() => runtime.data.state?.activeBranchName ?? "main")

  const presetSummary = createMemo(() => {
    const activePreset = runtime.data.state?.activePreset

    if (activePreset?.presetName) return activePreset.presetName

    const effectiveSlots = runtime.data.slots?.effectiveSlots

    if (effectiveSlots?.main) return effectiveSlots.main

    return runtime.t("header.noPreset")
  })

  const workbenchVisible = createMemo(
    () => ctx.layout.state(`${ctx.id}:workbench`, props.session) === "visible",
  )

  const editorVisible = createMemo(
    () => ctx.layout.state(`${ctx.id}:editor`, props.session) === "visible",
  )

  const compactItems = createMemo<readonly UiMenuEntry[]>(() => [
    {
      type: "group",
      label: runtime.t("mode.label"),
      items: STORY_MODES.map((mode) => ({
        label: `${currentMode() === mode ? "● " : ""}${runtime.t(`mode.${mode}`)}`,
        onSelect: () => void runtime.setMode(mode),
      })),
    },
    { type: "separator" },
    {
      label: runtime.t("header.hub"),
      icon: "providers",
      onSelect: () => runtime.openHub(),
    },
    {
      label: runtime.t("header.studio"),
      icon: "sliders",
      onSelect: () => runtime.openStudio(),
    },
    {
      label: runtime.t("header.wizards"),
      icon: "folder-add-left",
      onSelect: () => runtime.openWizards("init"),
    },
    {
      label: runtime.t("header.editor"),
      icon: "pencil-line",
      onSelect: () => runtime.openChapterEditor(undefined, props.session),
    },
    {
      label: runtime.t("header.workbench"),
      icon: "layout-right",
      onSelect: () => runtime.toggleWorkbench(props.session),
    },
  ])

  return (
    <Show when={props.session.id}>
      <div data-component="story-header-bar">
        <Show
          when={!props.compact}
          fallback={
            <ui.Menu
              label={runtime.t("header.storyMenu")}
              icon="sliders"
              trigger="button"
              items={compactItems()}
            />
          }
        >
          <div data-slot="story-mode-group" role="group" aria-label={runtime.t("mode.label")}>
            <For each={STORY_MODES}>
              {(mode) => (
                <button
                  type="button"
                  data-slot="story-mode-btn"
                  data-active={currentMode() === mode ? "true" : "false"}
                  aria-pressed={currentMode() === mode}
                  onClick={() => void runtime.setMode(mode)}
                >
                  {runtime.t(`mode.${mode}`)}
                </button>
              )}
            </For>
          </div>

          <span data-slot="story-badge" data-tone="accent" title={`${runtime.t("header.branch")}: ${activeBranch()}`}>
            <ui.Icon name="branch" size="small" />
            <span class="truncate">{activeBranch()}</span>
          </span>

          <span data-slot="story-badge" title={`${runtime.t("header.preset")}: ${presetSummary()}`}>
            <ui.Icon name="models" size="small" />
            <span class="truncate">{presetSummary()}</span>
          </span>

          <ui.Tooltip value={runtime.t("command.hub.title")} placement="bottom">
            <ui.Button size="small" variant="ghost-muted" icon="providers" onClick={() => runtime.openHub()}>
              {runtime.t("header.hub")}
            </ui.Button>
          </ui.Tooltip>

          <ui.Tooltip value={runtime.t("command.studio.title")} placement="bottom">
            <ui.Button size="small" variant="ghost-muted" icon="sliders" onClick={() => runtime.openStudio()}>
              {runtime.t("header.studio")}
            </ui.Button>
          </ui.Tooltip>

          <ui.Tooltip value={runtime.t("command.wizards.title")} placement="bottom">
            <ui.Button
              size="small"
              variant="ghost-muted"
              icon="folder-add-left"
              onClick={() => runtime.openWizards("init")}
            >
              {runtime.t("header.wizards")}
            </ui.Button>
          </ui.Tooltip>

          <ui.Tooltip value={runtime.t("command.editor.title")} placement="bottom">
            <ui.IconButton
              icon="pencil-line"
              size="small"
              variant={editorVisible() ? "neutral" : "ghost-muted"}
              pressed={editorVisible()}
              label={runtime.t("header.editor")}
              onClick={() => runtime.openChapterEditor(undefined, props.session)}
            />
          </ui.Tooltip>

          <ui.Tooltip value={runtime.t("command.workbench.title")} placement="bottom">
            <ui.IconButton
              icon="layout-right"
              size="small"
              variant={workbenchVisible() ? "neutral" : "ghost-muted"}
              pressed={workbenchVisible()}
              label={runtime.t("header.workbench")}
              onClick={() => runtime.toggleWorkbench(props.session)}
            />
          </ui.Tooltip>
        </Show>
      </div>
    </Show>
  )
}
