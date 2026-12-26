import type {
  ConfigWriteScope,
  OverlayProfileMode,
  ScopedPresetBindingEntryDto,
} from "@opencode/client/opentrope"
import { usePlugin, type DialogHandle } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { useStoryRuntime, type StudioTab } from "./runtime"
import { StudioCardEditor } from "./studio-card-editor"
import { StudioLorebookEditor } from "./studio-lorebook-editor"

const OVERLAY_MODES: readonly OverlayProfileMode[] = ["plan", "write", "tavern", "build"]

export default function StoryPresetStudioDialog(props: {
  readonly dialog: DialogHandle
  readonly initialTab?: StudioTab
  readonly initialAssetPath?: string
}) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [tab, setTab] = createSignal<StudioTab>(props.initialTab ?? "prompts")
  const [busy, setBusy] = createSignal(false)
  const [overlayMode, setOverlayMode] = createSignal<OverlayProfileMode>("write")

  onMount(() => {
    void Promise.all([runtime.refreshSwitches(), runtime.refreshConfig(), runtime.refreshAssets()]).then(() => {
      const activeMode = runtime.data.switches?.activeOverlayMode

      if (activeMode) setOverlayMode(activeMode)
    })
  })

  const [bindingForm, setBindingForm] = createStore<{
    scope: ConfigWriteScope
    editIndex: number | undefined
    providerId: string
    modelGlob: string
    preset: string
    priority: string
    enabled: boolean
  }>({
    scope: "project",
    editIndex: undefined,
    providerId: "*",
    modelGlob: "*",
    preset: "",
    priority: "100",
    enabled: true,
  })

  const activeOverlay = createMemo(() => {
    const bundle = runtime.data.switches?.overlay
    const mode = overlayMode()

    if (!bundle) return undefined

    if (mode === "plan") return bundle.plan

    if (mode === "build") return bundle.build

    if (mode === "tavern") return bundle.tavern

    return bundle.write
  })

  const promptEnabled = (identifier: string, baseEnabled: boolean): boolean => {
    const overrides = activeOverlay()?.promptOverrides

    if (overrides && Object.hasOwn(overrides, identifier)) return overrides[identifier]

    return baseEnabled
  }

  const regexEnabled = (scriptId: string, baseDisabled: boolean): boolean => {
    const overrides = activeOverlay()?.regexOverrides

    if (overrides && Object.hasOwn(overrides, scriptId)) return overrides[scriptId]

    return !baseDisabled
  }

  const styleEnabled = (sectionId: string, baseEnabled: boolean): boolean => {
    const overrides = activeOverlay()?.styleSectionOverrides

    if (overrides && Object.hasOwn(overrides, sectionId)) return overrides[sectionId]

    return baseEnabled
  }

  const updateOverlay = async (patch: {
    readonly promptOverrides?: Readonly<Record<string, boolean>>
    readonly regexOverrides?: Readonly<Record<string, boolean>>
    readonly styleSectionOverrides?: Readonly<Record<string, boolean>>
    readonly worldbookOverrides?: Readonly<Record<string, boolean>>
    readonly selectedGreetingIndex?: number
    readonly scope?: "project" | "global"
    readonly resetToDefaults?: boolean
  }) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .updateSwitchOverlay({
        dir: runtime.activeDirectory(),
        presetId: runtime.data.switches?.preset?.id,
        mode: overlayMode(),
        ...patch,
      })
      .then(async () => {
        await runtime.refreshSwitches()

        if (patch.scope === "global") {
          ctx.toast.show({ variant: "success", title: runtime.t("studio.overlays.savedGlobal") })
        } else if (patch.resetToDefaults) {
          ctx.toast.show({ variant: "success", title: runtime.t("studio.overlays.resetDone") })
        }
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

  const saveBinding = async () => {
    const api = runtime.client()

    if (!api || !bindingForm.preset.trim()) return
    const parsedPriority = Number.parseInt(bindingForm.priority, 10)
    setBusy(true)

    await api
      .upsertConfigPresetBinding({
        dir: runtime.activeDirectory(),
        scope: bindingForm.scope,
        index: bindingForm.editIndex,
        binding: {
          provider_id: bindingForm.providerId.trim() || "*",
          model_glob: bindingForm.modelGlob.trim() || "*",
          preset: bindingForm.preset.trim(),
          priority: Number.isFinite(parsedPriority) ? parsedPriority : 100,
          enabled: bindingForm.enabled,
        },
      })
      .then(async () => {
        setBindingForm({ editIndex: undefined })
        await runtime.refreshConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("studio.bindings.saved") })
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

  const editBinding = (entry: ScopedPresetBindingEntryDto) => {
    setBindingForm({
      scope: entry.scope,
      editIndex: entry.index,
      providerId: entry.binding.provider_id,
      modelGlob: entry.binding.model_glob,
      preset: entry.binding.preset,
      priority: String(entry.binding.priority ?? 100),
      enabled: entry.binding.enabled !== false,
    })
  }

  const deleteBinding = async (entry: ScopedPresetBindingEntryDto) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .deleteConfigPresetBinding({ dir: runtime.activeDirectory(), scope: entry.scope, index: entry.index })
      .then(async () => {
        await runtime.refreshConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("studio.bindings.deleted") })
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

  const saveGlobalOverlaySnapshot = () => {
    const current = activeOverlay()

    void updateOverlay({
      scope: "global",
      promptOverrides: current?.promptOverrides ?? {},
      regexOverrides: current?.regexOverrides ?? {},
      styleSectionOverrides: current?.styleSectionOverrides ?? {},
    })
  }

  return (
    <ui.Dialog
      title={runtime.t("studio.title")}
      description={runtime.t("studio.description")}
      size="x-large"
      footer={
        <div class="flex items-center gap-2">
          <ui.Button
            variant="ghost"
            icon="refresh"
            disabled={busy()}
            onClick={() => void Promise.all([runtime.refreshSwitches(), runtime.refreshConfig(), runtime.refreshAssets()])}
          >
            {runtime.t("common.refresh")}
          </ui.Button>
          <ui.Button variant="neutral" onClick={() => props.dialog.close()}>
            {runtime.t("common.close")}
          </ui.Button>
        </div>
      }
    >
      <div class="flex flex-col gap-4">
        <div data-component="story-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "prompts" ? "true" : "false"}
            onClick={() => setTab("prompts")}
          >
            {runtime.t("studio.tab.prompts")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "bindings" ? "true" : "false"}
            onClick={() => setTab("bindings")}
          >
            {runtime.t("studio.tab.bindings")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "style" ? "true" : "false"}
            onClick={() => setTab("style")}
          >
            {runtime.t("studio.tab.style")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "greetings" ? "true" : "false"}
            onClick={() => setTab("greetings")}
          >
            {runtime.t("studio.tab.greetings")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "cards" ? "true" : "false"}
            onClick={() => setTab("cards")}
          >
            {runtime.t("studio.tab.cards")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "lorebooks" ? "true" : "false"}
            onClick={() => setTab("lorebooks")}
          >
            {runtime.t("studio.tab.lorebooks")}
          </button>
        </div>

        <Switch>
          <Match when={tab() === "prompts"}>
            <div class="flex flex-col gap-3">
              <div data-slot="story-row">
                <div data-slot="story-mode-group" role="group" aria-label={runtime.t("studio.overlays.mode")}>
                  <For each={OVERLAY_MODES}>
                    {(mode) => (
                      <button
                        type="button"
                        data-slot="story-mode-btn"
                        data-active={overlayMode() === mode ? "true" : "false"}
                        onClick={() => setOverlayMode(mode)}
                      >
                        {runtime.t(`mode.${mode}`)}
                      </button>
                    )}
                  </For>
                </div>

                <div class="flex items-center gap-2">
                  <ui.Button size="small" variant="neutral" disabled={busy()} onClick={saveGlobalOverlaySnapshot}>
                    {runtime.t("studio.overlays.saveGlobal")}
                  </ui.Button>
                  <ui.Button
                    size="small"
                    variant="danger"
                    disabled={busy()}
                    onClick={() => void updateOverlay({ resetToDefaults: true })}
                  >
                    {runtime.t("studio.overlays.resetDefaults")}
                  </ui.Button>
                </div>
              </div>

              <Show
                when={runtime.data.switches?.preset}
                fallback={
                  <div data-slot="story-card" class="text-12-regular text-v2-text-text-muted">
                    {runtime.t("studio.overlays.noPreset")}
                  </div>
                }
              >
                {(preset) => (
                  <>
                    <div data-slot="story-card">
                      <div class="font-medium">
                        {preset().name} · {runtime.t("studio.overlays.prompts", { count: preset().prompts.length })}
                      </div>
                      <For each={preset().prompts}>
                        {(block) => (
                          <div data-slot="story-row">
                            <div class="min-w-0 flex flex-col">
                              <span class="truncate">{block.name || block.identifier}</span>
                              <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                                {block.identifier} · {block.role ?? "system"}
                              </span>
                            </div>
                            <ui.Switch
                              label={block.name || block.identifier}
                              hideLabel
                              disabled={busy()}
                              checked={promptEnabled(block.identifier, block.enabled)}
                              onChange={(checked) =>
                                void updateOverlay({ promptOverrides: { [block.identifier]: checked } })
                              }
                            />
                          </div>
                        )}
                      </For>
                    </div>

                    <div data-slot="story-card">
                      <div class="font-medium">
                        {runtime.t("studio.overlays.regex", { count: preset().regexScripts.length })}
                      </div>
                      <For each={preset().regexScripts}>
                        {(script) => (
                          <div data-slot="story-row">
                            <div class="min-w-0 flex flex-col">
                              <span class="truncate">{script.scriptName || script.id}</span>
                              <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                                /{script.findRegex}/
                              </span>
                            </div>
                            <ui.Switch
                              label={script.scriptName || script.id}
                              hideLabel
                              disabled={busy()}
                              checked={regexEnabled(script.id, script.disabled)}
                              onChange={(checked) =>
                                void updateOverlay({ regexOverrides: { [script.id]: checked } })
                              }
                            />
                          </div>
                        )}
                      </For>
                    </div>
                  </>
                )}
              </Show>
            </div>
          </Match>

          <Match when={tab() === "bindings"}>
            <div class="flex flex-col gap-3">
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("studio.bindings.heading")}</div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("common.scope")}</span>
                    <ui.Select<ConfigWriteScope>
                      label={runtime.t("common.scope")}
                      options={[
                        { value: "project", label: runtime.t("common.scopeProject") },
                        { value: "global", label: runtime.t("common.scopeGlobal") },
                      ]}
                      value={bindingForm.scope}
                      onChange={(scope) => setBindingForm("scope", scope)}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("studio.bindings.priority")}</span>
                    <ui.TextInput
                      label={runtime.t("studio.bindings.priority")}
                      value={bindingForm.priority}
                      onInput={(value) => setBindingForm("priority", value)}
                    />
                  </div>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("studio.bindings.provider")}</span>
                    <ui.TextInput
                      label={runtime.t("studio.bindings.provider")}
                      placeholder="*"
                      value={bindingForm.providerId}
                      onInput={(value) => setBindingForm("providerId", value)}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("studio.bindings.model")}</span>
                    <ui.TextInput
                      label={runtime.t("studio.bindings.model")}
                      placeholder="*gemini*"
                      value={bindingForm.modelGlob}
                      onInput={(value) => setBindingForm("modelGlob", value)}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("studio.bindings.preset")}</span>
                    <ui.TextInput
                      label={runtime.t("studio.bindings.preset")}
                      placeholder="设定/预设/my.preset.json"
                      value={bindingForm.preset}
                      onInput={(value) => setBindingForm("preset", value)}
                    />
                  </div>
                </div>

                <Show when={(runtime.data.presetBindings?.availablePresets.length ?? 0) > 0}>
                  <div class="flex flex-wrap gap-1.5">
                    <For each={runtime.data.presetBindings?.availablePresets ?? []}>
                      {(entry) => (
                        <ui.Button
                          size="small"
                          variant="ghost"
                          onClick={() => setBindingForm("preset", entry.path)}
                        >
                          {entry.name} ({entry.scope})
                        </ui.Button>
                      )}
                    </For>
                  </div>
                </Show>

                <div data-slot="story-row">
                  <ui.Switch
                    label={runtime.t("common.enabled")}
                    checked={bindingForm.enabled}
                    onChange={(enabled) => setBindingForm("enabled", enabled)}
                  />
                  <ui.Button variant="contrast" busy={busy()} onClick={() => void saveBinding()}>
                    {bindingForm.editIndex !== undefined ? runtime.t("common.save") : runtime.t("studio.bindings.add")}
                  </ui.Button>
                </div>
              </div>

              <div data-slot="story-card">
                <Show
                  when={(runtime.data.presetBindings?.bindings.length ?? 0) > 0}
                  fallback={
                    <div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.bindings.none")}</div>
                  }
                >
                  <For each={runtime.data.presetBindings?.bindings ?? []}>
                    {(entry) => (
                      <div data-slot="story-row">
                        <div class="min-w-0 flex flex-col">
                          <span data-slot="story-mono" class="truncate">
                            ({entry.binding.provider_id}, {entry.binding.model_glob}) → {entry.binding.preset}
                          </span>
                          <span class="text-12-regular text-v2-text-text-muted">
                            {entry.scope} · #{entry.binding.priority ?? 100} ·{" "}
                            {entry.binding.enabled === false ? runtime.t("common.disabled") : runtime.t("common.enabled")}
                          </span>
                        </div>
                        <div class="flex items-center gap-1">
                          <ui.Button size="small" variant="ghost" onClick={() => editBinding(entry)}>
                            {runtime.t("common.edit")}
                          </ui.Button>
                          <ui.IconButton
                            icon="trash"
                            size="small"
                            label={runtime.t("common.delete")}
                            onClick={() => void deleteBinding(entry)}
                          />
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          </Match>

          <Match when={tab() === "style"}>
            <div data-slot="story-card">
              <div data-slot="story-row">
                <span class="font-medium">{runtime.t("studio.style.heading")}</span>
                <div data-slot="story-mode-group">
                  <For each={OVERLAY_MODES}>
                    {(mode) => (
                      <button
                        type="button"
                        data-slot="story-mode-btn"
                        data-active={overlayMode() === mode ? "true" : "false"}
                        onClick={() => setOverlayMode(mode)}
                      >
                        {runtime.t(`mode.${mode}`)}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <Show
                when={(runtime.data.switches?.styleSections?.length ?? 0) > 0}
                fallback={<div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.style.empty")}</div>}
              >
                <For each={runtime.data.switches?.styleSections ?? []}>
                  {(section) => (
                    <div data-slot="story-row">
                      <div class="min-w-0 flex flex-col">
                        <span class="truncate">{section.heading}</span>
                        <span class="text-12-regular text-v2-text-text-muted truncate">
                          {section.content.slice(0, 120)}
                        </span>
                      </div>
                      <ui.Switch
                        label={section.heading}
                        hideLabel
                        disabled={busy()}
                        checked={styleEnabled(section.id, section.enabled)}
                        onChange={(checked) =>
                          void updateOverlay({ styleSectionOverrides: { [section.id]: checked } })
                        }
                      />
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Match>

          <Match when={tab() === "greetings"}>
            <div class="flex flex-col gap-3">
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("studio.greetings.heading")}</div>
                <Show
                  when={(runtime.data.switches?.greetings.length ?? 0) > 0}
                  fallback={
                    <div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.greetings.empty")}</div>
                  }
                >
                  <For each={runtime.data.switches?.greetings ?? []}>
                    {(greeting) => {
                      const selected = () => runtime.data.switches?.selectedGreetingIndex === greeting.index

                      return (
                        <div data-slot="story-row">
                          <div class="min-w-0 flex flex-col">
                            <span class="font-medium truncate">
                              {greeting.isPrimary
                                ? runtime.t("studio.greetings.primary")
                                : runtime.t("studio.greetings.alternate", { index: greeting.index })}{" "}
                              — {greeting.label}
                            </span>
                            <span class="text-12-regular text-v2-text-text-muted truncate">
                              {greeting.rawText.slice(0, 140)}
                            </span>
                          </div>
                          <ui.Button
                            size="small"
                            variant={selected() ? "contrast" : "neutral"}
                            disabled={busy() || selected()}
                            onClick={() => void updateOverlay({ selectedGreetingIndex: greeting.index })}
                          >
                            {selected() ? runtime.t("common.enabled") : runtime.t("common.apply")}
                          </ui.Button>
                        </div>
                      )
                    }}
                  </For>
                </Show>
              </div>

              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("studio.lorebook.heading")}</div>
                <Show
                  when={(runtime.data.switches?.worldbookGroups.length ?? 0) > 0}
                  fallback={
                    <div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.lorebook.empty")}</div>
                  }
                >
                  <For each={runtime.data.switches?.worldbookGroups ?? []}>
                    {(group) => (
                      <div class="flex flex-col gap-1.5 pt-1">
                        <div class="font-medium text-12-medium">
                          {group.name} ({group.category} · {group.kind})
                        </div>
                        <For each={group.options}>
                          {(opt) => {
                            const key = String(opt.uid)

                            const checked = () => {
                              const overrides = runtime.data.switches?.worldbookOverrides

                              if (overrides && Object.hasOwn(overrides, key)) return overrides[key]

                              return opt.enabled
                            }

                            return (
                              <div data-slot="story-row">
                                <span class="truncate text-12-regular">{opt.label}</span>
                                <ui.Switch
                                  label={opt.label}
                                  hideLabel
                                  disabled={busy()}
                                  checked={checked()}
                                  onChange={(next) =>
                                    void updateOverlay({ worldbookOverrides: { [key]: next } })
                                  }
                                />
                              </div>
                            )
                          }}
                        </For>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          </Match>

          <Match when={tab() === "cards"}>
            <StudioCardEditor
              initialAssetPath={props.initialTab === "cards" ? props.initialAssetPath : undefined}
              onOpenLorebooks={() => setTab("lorebooks")}
            />
          </Match>

          <Match when={tab() === "lorebooks"}>
            <StudioLorebookEditor
              initialAssetPath={props.initialTab === "lorebooks" ? props.initialAssetPath : undefined}
            />
          </Match>
        </Switch>
      </div>
    </ui.Dialog>
  )
}
